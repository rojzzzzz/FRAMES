param([string]$Url, [string]$BoardTitle)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes

$root = [Windows.Automation.AutomationElement]::RootElement
$children = [Windows.Automation.TreeScope]::Children
$descendants = [Windows.Automation.TreeScope]::Descendants
$all = [Windows.Automation.Condition]::TrueCondition
$controlType = [Windows.Automation.AutomationElement]::ControlTypeProperty
$documentType = [Windows.Automation.PropertyCondition]::new($controlType, [Windows.Automation.ControlType]::Document)
$tabType = [Windows.Automation.PropertyCondition]::new($controlType, [Windows.Automation.ControlType]::TabItem)
$selected = [Windows.Automation.PropertyCondition]::new([Windows.Automation.SelectionItemPattern]::IsSelectedProperty, $true)
$selectedTab = [Windows.Automation.AndCondition]::new($tabType, $selected)
$buttonType = [Windows.Automation.PropertyCondition]::new($controlType, [Windows.Automation.ControlType]::Button)
$invokable = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::IsInvokePatternAvailableProperty, $true)
$tabButton = [Windows.Automation.AndCondition]::new($buttonType, $invokable)
$name = [Windows.Automation.AutomationElement]::NameProperty
# A browser new to the board shows the modal Join board menu, which hides the board title from UI Automation until it joins.
$board = [Windows.Automation.OrCondition]::new([Windows.Automation.PropertyCondition]::new($name, $BoardTitle), [Windows.Automation.PropertyCondition]::new($name, 'Join board'))

$deadline = [System.Diagnostics.Stopwatch]::StartNew()
$closeButton = $null
try {
    do {
        foreach ($window in $root.FindAll($children, $all)) {
            try {
                # Chromium and Firefox expose their tab controls through Windows UI Automation.
                if ($window.Current.ClassName -notin 'Chrome_WidgetWin_1', 'MozillaWindowClass') { continue }
                foreach ($document in $window.FindAll($descendants, $documentType)) {
                    $value = $null
                    if ($document.Current.IsOffscreen -or
                        -not $document.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern, [ref]$value) -or
                        $value.Current.Value -ne $Url) { continue }

                    # Retain the button on this exact tab, never close a window or a browser process.
                    $tab = $window.FindFirst($descendants, $selectedTab)
                    if ($null -eq $tab) { continue }
                    $buttons = $tab.FindAll($descendants, $tabButton)
                    if ($buttons.Count -ne 1 -or $value.Current.Value -ne $Url -or $document.Current.IsOffscreen) { continue }
                    $closeButton = $buttons[0]
                    if ($null -ne $document.FindFirst($descendants, $board)) { return }
                }
            } catch [Windows.Automation.ElementNotAvailableException] {
                # Browsers can replace the document element during navigation.
            }
        }
        Start-Sleep -Milliseconds 200
    } while ($deadline.Elapsed.TotalSeconds -lt 15)

    throw "The Windows default browser did not show the FRAMES board at $Url."
} finally {
    if ($null -ne $closeButton) {
        try {
            $closeButton.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
        } catch [Windows.Automation.ElementNotAvailableException] {
            # The tab is already gone.
        }
    }
}
