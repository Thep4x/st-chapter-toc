$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$utf8 = New-Object System.Text.UTF8Encoding($false)

$manifestPath = Join-Path $root 'manifest.json'
$cssPath = Join-Path $root 'style.css'
$jsPath = Join-Path $root 'index.js'
$outPath = Join-Path $root 'st-chapter-toc.jsr.json'

$manifestText = [System.IO.File]::ReadAllText($manifestPath, $utf8)
$manifest = $manifestText | ConvertFrom-Json
$css = [System.IO.File]::ReadAllText($cssPath, $utf8)
$js = [System.IO.File]::ReadAllText($jsPath, $utf8)

# 安全检查：防止内联进 JS-Slash-Runner 的 <script type="module"> 时触发 HTML5 脚本状态机（<!-- + <script 会进入双转义态导致 </script> 无法闭合）
if ($css -match '<!--|</?script' -or $js -match '<!--|</?script') {
    throw '检测到危险 HTML 脚本字面量（<!-- / <script / </script），会破坏 JS-Slash-Runner iframe <script> 解析。'
}
if (-not $js.Contains('pagehide')) {
    throw 'index.js 缺少 pagehide 清理钩子，可能被 JS-Slash-Runner 注入 Proxy 清理器。'
}

$headerText = "// 由 build-jsr.ps1 自动生成（来源：style.css + index.js）`n// 兼容 JS-Slash-Runner (酒馆助手) 脚本库，导入后请手动开启脚本开关。"
$infoText = "顶栏入口的小说式章节目录跳转插件（v$($manifest.version)）。无缝停靠左右栏或悬浮拖拽，同步预设/角色栏背景与对话气泡样式；提取文内首个 Markdown 标题与 > 引用预览；支持全文检索高亮、U/C/# 筛选、数字楼层匹配及柔和淡入淡出跳转。"

$useNode = [bool](Get-Command node -ErrorAction SilentlyContinue)
if ($useNode) {
    # 优先使用 Node JSON.stringify，避免 PowerShell 5.1 把 '/</>/& 转成 \uXXXX 转义；
    # 中文文本经 Base64 传入，规避 Windows PowerShell 5.1 管道编码（CP936）乱码。
    $headerB64 = [Convert]::ToBase64String($utf8.GetBytes($headerText))
    $infoB64 = [Convert]::ToBase64String($utf8.GetBytes($infoText))
    $nodeCode = @'
const fs = require('fs');
const [manifestPath, cssPath, jsPath, outPath, headerB64, infoB64] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const css = fs.readFileSync(cssPath, 'utf8');
const js = fs.readFileSync(jsPath, 'utf8');
const header = Buffer.from(headerB64, 'base64').toString('utf8');
const info = Buffer.from(infoB64, 'base64').toString('utf8');
const wrappedContent = [
  header,
  '(() => {',
  '    const doc = (() => {',
  '        try {',
  '            if (window.parent && window.parent !== window && window.parent.document) return window.parent.document;',
  '        } catch (_) {}',
  '        return document;',
  '    })();',
  "    const styleId = 'st-chapter-toc-style';",
  '    let styleEl = doc.getElementById(styleId);',
  '    if (!styleEl) {',
  "        styleEl = doc.createElement('style');",
  '        styleEl.id = styleId;',
  '        (doc.head || doc.documentElement).appendChild(styleEl);',
  '    }',
  '    styleEl.textContent = ' + JSON.stringify(css) + ';',
  '})();',
  '',
  js,
].join('\n');
const scriptObj = {
  type: 'script',
  enabled: false,
  name: String(manifest.display_name),
  id: 'a8e5d4c2-7f19-4b3e-9a61-5c20d8e4b701',
  content: wrappedContent,
  info,
  button: { enabled: false, buttons: [] },
  data: {},
  export_with: { data: true, button: true },
};
fs.writeFileSync(outPath, JSON.stringify(scriptObj, null, 2), 'utf8');
'@
    $nodeCode | node - $manifestPath $cssPath $jsPath $outPath $headerB64 $infoB64
    if ($LASTEXITCODE -ne 0) {
        throw "Node 打包失败 (exit $LASTEXITCODE)"
    }
} else {
    # 无 Node 环境时回退纯 PowerShell，显式校验输出为 JSON 字符串字面量
    $cssJson = [string]($css | ConvertTo-Json -Compress)
    if (-not $cssJson.StartsWith('"')) {
        throw "CSS 序列化异常：期望 JSON 字符串字面量，实际开头为 $($cssJson.Substring(0, [Math]::Min(20, $cssJson.Length)))"
    }
    $wrappedContent = "$headerText`n" + @"
(() => {
    const doc = (() => {
        try {
            if (window.parent && window.parent !== window && window.parent.document) return window.parent.document;
        } catch (_) {}
        return document;
    })();
    const styleId = 'st-chapter-toc-style';
    let styleEl = doc.getElementById(styleId);
    if (!styleEl) {
        styleEl = doc.createElement('style');
        styleEl.id = styleId;
        (doc.head || doc.documentElement).appendChild(styleEl);
    }
    styleEl.textContent = $cssJson;
})();

$js
"@
    $scriptObj = [ordered]@{
        type        = 'script'
        enabled     = $false
        name        = [string]$manifest.display_name
        id          = 'a8e5d4c2-7f19-4b3e-9a61-5c20d8e4b701'
        content     = $wrappedContent
        info        = $infoText
        button      = [ordered]@{
            enabled = $false
            buttons = @()
        }
        data        = [ordered]@{}
        export_with = [ordered]@{
            data   = $true
            button = $true
        }
    }
    [System.IO.File]::WriteAllText($outPath, ($scriptObj | ConvertTo-Json -Depth 10), $utf8)
}

$kb = [Math]::Round((Get-Item $outPath).Length / 1024, 1)
Write-Host "已生成: $outPath ($kb KB)"
