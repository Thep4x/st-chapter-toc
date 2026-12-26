$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$utf8 = New-Object System.Text.UTF8Encoding($false)

$manifestPath = Join-Path $root 'manifest.json'
$cssPath = Join-Path $root 'style.css'
$jsPath = Join-Path $root 'index.js'
$outPath = Join-Path $root 'st-chapter-toc.jsr.json'

$manifest = [System.IO.File]::ReadAllText($manifestPath, $utf8) | ConvertFrom-Json

$scriptId = 'a8e5d4c2-7f19-4b3e-9a61-5c20d8e4b701'
# 复用 index.js 顶部介绍，脚本头和酒馆助手说明栏均使用清单版本。
$js = [System.IO.File]::ReadAllText($jsPath, $utf8)
$intro = [regex]::Match($js, '\A(?:// [^\r\n]*\r?\n)+').Value
if (-not $intro) { throw 'index.js 缺少脚本介绍注释。' }
$headerText = $intro.TrimEnd().Replace("`r`n", "`n") -replace '(?m)^// 版本：.*$', "// 版本：$($manifest.version)"
$infoText = $headerText -replace '(?m)^// ', ''

# 安全检查（两条路径共用）：防止内联进 JS-Slash-Runner 的 <script type="module"> 时触发 HTML5 脚本状态机
# （<!-- + <script 会进入双转义态导致 </script> 无法闭合），并确保保留 pagehide 清理钩子
$dangerMsg = '最终包装脚本检测到危险 HTML 脚本字面量（<!-- / <script / </script），会破坏 JS-Slash-Runner iframe <script> 解析。'
$hookMsg = '最终包装脚本缺少 pagehide 清理钩子，可能被 JS-Slash-Runner 注入 Proxy 清理器。'

if (Get-Command node -ErrorAction SilentlyContinue) {
    # 优先使用 Node：压缩发布产物（CSS 去注释/空白，JS 去整行注释/缩进/空行），并用 JSON.stringify 避免
    # PowerShell 5.1 把 '/</>/& 转成 \uXXXX；中文文本经 Base64 传入，规避 PowerShell 5.1 管道编码（CP936）乱码。
    $headerB64 = [Convert]::ToBase64String($utf8.GetBytes($headerText))
    $infoB64 = [Convert]::ToBase64String($utf8.GetBytes($infoText))
    $msgB64 = [Convert]::ToBase64String($utf8.GetBytes("$dangerMsg`n$hookMsg"))
    $nodeCode = @'
const fs = require('fs');
const vm = require('vm');
const [manifestPath, cssPath, jsPath, outPath, headerB64, infoB64, msgB64, scriptId, introLength] = process.argv.slice(2);
const b64 = (s) => Buffer.from(s, 'base64').toString('utf8');
const [dangerMsg, hookMsg] = b64(msgB64).split('\n');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const css = fs.readFileSync(cssPath, 'utf8');
const js = fs.readFileSync(jsPath, 'utf8').slice(Number(introLength));

function minifyCss(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};,>])\s*/g, '$1')
    .replace(/;}/g, '}')
    .trim();
}

// 轻量扫描：若存在跨行的模板字符串 / 块注释 / 续行字符串，则整行去注释与去缩进不再安全，返回 false
function isLineStripSafe(src) {
  const stack = []; // 'tpl' 或 模板插值内的花括号深度
  let i = 0;
  let prevSig = '';
  const regexPrev = '(,=:[!&|?{};+-*%<>~^';
  while (i < src.length) {
    const ch = src[i];
    const inTpl = stack.length && stack[stack.length - 1] === 'tpl';
    if (inTpl) {
      if (ch === '\\') { i += 2; continue; }
      if (ch === '\n') return false;
      if (ch === '`') { stack.pop(); i++; prevSig = '`'; continue; }
      if (ch === '$' && src[i + 1] === '{') { stack.push(0); i += 2; prevSig = '{'; continue; }
      i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end === -1 || src.slice(i, end).includes('\n')) return false;
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i++;
      while (i < src.length && src[i] !== ch) {
        if (src[i] === '\\') i++;
        else if (src[i] === '\n') return false;
        i++;
      }
      i++;
      prevSig = ch;
      continue;
    }
    if (ch === '`') { stack.push('tpl'); i++; continue; }
    if (ch === '/') {
      const kw = /(?:return|typeof|case|in|of)\s*$/.test(src.slice(Math.max(0, i - 8), i));
      if (!prevSig || regexPrev.includes(prevSig) || kw) {
        i++;
        let inClass = false;
        while (i < src.length) {
          const c = src[i];
          if (c === '\n') return false;
          if (c === '\\') { i += 2; continue; }
          if (c === '[') inClass = true;
          else if (c === ']') inClass = false;
          else if (c === '/' && !inClass) break;
          i++;
        }
        i++;
        while (/[a-z]/i.test(src[i] || '')) i++;
        prevSig = '/';
        continue;
      }
    }
    if (stack.length && typeof stack[stack.length - 1] === 'number') {
      if (ch === '{') stack[stack.length - 1]++;
      else if (ch === '}') {
        if (stack[stack.length - 1] === 0) { stack.pop(); i++; prevSig = '}'; continue; }
        stack[stack.length - 1]--;
      }
    }
    if (!/\s/.test(ch)) prevSig = ch;
    i++;
  }
  return stack.length === 0;
}

function stripJs(src) {
  return src
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('//'))
    .join('\n');
}

// 将不含单引号与转义双引号的 JS 双引号字面量转为单引号，减少外层 JSON \" 转义体积；经 esbuild 往返校验确保 AST 完全等价
function toSingleQuotes(src) {
  let out = '', i = 0, prevSig = '';
  const stack = [];
  const regexPrev = '(,=:[!&|?{};+-*%<>~^';
  while (i < src.length) {
    const ch = src[i];
    const inTpl = stack.length && stack[stack.length - 1] === 'tpl';
    if (inTpl) {
      if (ch === '\\') { out += src.slice(i, i + 2); i += 2; continue; }
      if (ch === '`') { stack.pop(); out += ch; i++; prevSig = '`'; continue; }
      if (ch === '$' && src[i + 1] === '{') { stack.push(0); out += '${'; i += 2; prevSig = '{'; continue; }
      out += ch; i++; continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1, hasSingle = false, hasEscQuote = false;
      while (j < src.length && src[j] !== ch) {
        if (src[j] === '\\') { if (src[j + 1] === '"') hasEscQuote = true; j += 2; continue; }
        if (src[j] === "'") hasSingle = true;
        j++;
      }
      const raw = src.slice(i, j + 1);
      out += ch === '"' && !hasSingle && !hasEscQuote ? "'" + raw.slice(1, -1) + "'" : raw;
      i = j + 1;
      prevSig = ch;
      continue;
    }
    if (ch === '`') { stack.push('tpl'); out += ch; i++; continue; }
    if (ch === '/') {
      const kw = /(?:return|typeof|case|in|of)\s*$/.test(src.slice(Math.max(0, i - 8), i));
      if (!prevSig || regexPrev.includes(prevSig) || kw) {
        let j = i + 1, inClass = false;
        while (j < src.length) {
          const c = src[j];
          if (c === '\\') { j += 2; continue; }
          if (c === '[') inClass = true;
          else if (c === ']') inClass = false;
          else if (c === '/' && !inClass) break;
          j++;
        }
        j++;
        while (/[a-z]/i.test(src[j] || '')) j++;
        out += src.slice(i, j);
        i = j;
        prevSig = '/';
        continue;
      }
    }
    if (stack.length && typeof stack[stack.length - 1] === 'number') {
      if (ch === '{') stack[stack.length - 1]++;
      else if (ch === '}') {
        if (stack[stack.length - 1] === 0) { stack.pop(); out += ch; i++; prevSig = '}'; continue; }
        stack[stack.length - 1]--;
      }
    }
    out += ch;
    if (!/\s/.test(ch)) prevSig = ch;
    i++;
  }
  return out;
}

// 只加载本项目安装的发布工具。缺少或不可用时保持原来的离线轻量打包方式。
const esbuildPath = require('path').join(require('path').dirname(jsPath), 'node_modules', 'esbuild');
let jsOut;
let cssOut;
if (fs.existsSync(esbuildPath)) {
  try {
    const { transformSync } = require(esbuildPath);
    const jsOpts = { loader: 'js', minify: true, charset: 'utf8', target: 'es2021' };
    const jsNorm = { loader: 'js', minifyWhitespace: true, charset: 'utf8', target: 'es2021' };
    jsOut = transformSync(js, jsOpts).code.trim();
    const jsSingle = toSingleQuotes(jsOut);
    if (jsSingle !== jsOut && transformSync(jsSingle, jsNorm).code.trim() === transformSync(jsOut, jsNorm).code.trim()) jsOut = jsSingle;
    cssOut = transformSync(css, {
      loader: 'css', minify: true, charset: 'utf8', target: ['safari15', 'chrome90', 'firefox90'],
    }).code.trim()
      // 去除自定义属性（保留空值空格开关）与 var/env 回退值中 esbuild 保留的多余空格
      .replace(/(--[\w-]+):\s+(?=[^;\s}])/g, '$1:')
      .replace(/((?:var|env)\([^,()]+),\s+/g, '$1,')
      .replace(/,\s+(?=var\(|#|rgb|Highlight|currentColor|transparent|inherit|\d)/g, ',');
  } catch (err) {
    console.warn('esbuild 不可用，回退基础压缩：', err.message);
  }
}
if (!cssOut) {
  cssOut = minifyCss(css);
  jsOut = isLineStripSafe(js) ? stripJs(js) : js;
}

const cssLiteral = !/['\r\n\u2028\u2029]/.test(cssOut) ? "'" + cssOut.replace(/\\/g, '\\\\') + "'" : JSON.stringify(cssOut);
if (vm.runInNewContext(cssLiteral) !== cssOut) throw new Error('CSS 字符串字面量往返校验失败。');

const wrappedContent = [
  b64(headerB64),
  'window.__stChapterTocCss=' + cssLiteral + ';',
  '',
  jsOut,
].join('\n');
if (/<!--|<\/?script/i.test(wrappedContent)) throw new Error(dangerMsg);
if (!wrappedContent.includes('pagehide')) throw new Error(hookMsg);
new vm.Script(wrappedContent); // 压缩与保留原文两条路径均检查最终脚本语法

const scriptObj = {
  type: 'script',
  enabled: false,
  name: String(manifest.display_name),
  id: scriptId,
  content: wrappedContent,
  info: b64(infoB64),
  button: { enabled: false, buttons: [] },
  data: {},
  export_with: { data: true, button: true },
};
fs.writeFileSync(outPath, JSON.stringify(scriptObj, null, 2), 'utf8');
'@
    $nodeCode | node - $manifestPath $cssPath $jsPath $outPath $headerB64 $infoB64 $msgB64 $scriptId $intro.Length
    if ($LASTEXITCODE -ne 0) {
        throw "Node 打包失败 (exit $LASTEXITCODE)"
    }
} else {
    # 无 Node 环境时回退纯 PowerShell（不压缩），显式校验输出为 JSON 字符串字面量
    Write-Warning '未检测到 Node，按未压缩原文打包。'
    $css = [System.IO.File]::ReadAllText($cssPath, $utf8)
    $js = $js.Substring($intro.Length)
    $cssJson = [string]($css | ConvertTo-Json -Compress)
    if (-not $cssJson.StartsWith('"')) {
        throw "CSS 序列化异常：期望 JSON 字符串字面量，实际开头为 $($cssJson.Substring(0, [Math]::Min(20, $cssJson.Length)))"
    }
    $wrappedContent = "$headerText`nwindow.__stChapterTocCss = $cssJson;`n`n$js"
    if ($wrappedContent -match '<!--|</?script') { throw $dangerMsg }
    if (-not $wrappedContent.Contains('pagehide')) { throw $hookMsg }
    $scriptObj = [ordered]@{
        type        = 'script'
        enabled     = $false
        name        = [string]$manifest.display_name
        id          = $scriptId
        content     = $wrappedContent
        info        = $infoText
        button      = [ordered]@{ enabled = $false; buttons = @() }
        data        = [ordered]@{}
        export_with = [ordered]@{ data = $true; button = $true }
    }
    [System.IO.File]::WriteAllText($outPath, ($scriptObj | ConvertTo-Json -Depth 10), $utf8)
}

$kb = [Math]::Round((Get-Item $outPath).Length / 1024, 1)
Write-Host "已生成: $outPath ($kb KB)"
