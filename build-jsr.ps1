$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$utf8 = New-Object System.Text.UTF8Encoding($false)

$manifestText = [System.IO.File]::ReadAllText((Join-Path $root 'manifest.json'), $utf8)
$manifest = $manifestText | ConvertFrom-Json
$css = [System.IO.File]::ReadAllText((Join-Path $root 'style.css'), $utf8)
$js = [System.IO.File]::ReadAllText((Join-Path $root 'index.js'), $utf8)

# 安全检查：防止内联进 JS-Slash-Runner 的 <script type="module"> 时意外闭合标签
if ($css -match '</script' -or $js -match '</script') {
    throw '检测到非法字面量 </script，可能破坏 JS-Slash-Runner iframe 注入。'
}

# 使用纯 .NET 字符串并显式校验输出为 JSON 字符串字面量（规避 PS 5.1 Get-Content NoteProperty 序列化成 {value:...}）
$cssJson = [string]($css | ConvertTo-Json -Compress)
if (-not $cssJson.StartsWith('"')) {
    throw "CSS 序列化异常：期望 JSON 字符串字面量，实际开头为 $($cssJson.Substring(0, [Math]::Min(20, $cssJson.Length)))"
}

$wrappedContent = @"
// 由 build-jsr.ps1 自动生成（来源：style.css + index.js）
// 兼容 JS-Slash-Runner (酒馆助手) 脚本库，导入后请手动开启脚本开关。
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
    info        = '顶栏入口的小说式章节目录跳转插件（v1.1）。无缝停靠左右栏或悬浮拖拽；提取文内首个 Markdown 标题与 > 引用预览；支持全文检索高亮、U/C/# 筛选、数字楼层匹配及无滚动等待淡入淡出跳转。'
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

$outPath = Join-Path $root 'st-chapter-toc.jsr.json'
$jsonText = $scriptObj | ConvertTo-Json -Depth 10
[System.IO.File]::WriteAllText($outPath, $jsonText, $utf8)

$kb = [Math]::Round((Get-Item $outPath).Length / 1024, 1)
Write-Host "已生成: $outPath ($kb KB)"
