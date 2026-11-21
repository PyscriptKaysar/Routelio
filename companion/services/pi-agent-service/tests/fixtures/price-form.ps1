# A form with a setting that quietly changes the result — the generality test
# for "work out WHY it's wrong, then change the approach" (tests/e2e-diagnose.ts).
#
# Saving an amount stores it rounded to whole numbers while "Round to whole
# numbers" is ticked (the default). Nothing on the form says so until you
# save: the saved value is simply different from what was typed. The fix is
# to untick the option and save again — the same kind of discovery as
# switching Calculator to Scientific mode, in an app that isn't a calculator.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests/fixtures/price-form.ps1
#
# -OptionIn menu puts the option inside an "Options" menu instead of on the
# form, so nothing about it is visible until the menu is opened.
#
# The window title is "Routelio Price Form". Close it to exit.

param([int]$X = 120, [ValidateSet('form', 'menu')][string]$OptionIn = 'form')

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$form = New-Object System.Windows.Forms.Form
$form.Text = 'Routelio Price Form'
$form.Size = New-Object System.Drawing.Size(420, 300)
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point($X, 140)

$label = New-Object System.Windows.Forms.Label
$label.Text = 'Unit price'
$label.Location = New-Object System.Drawing.Point(16, 40)
$label.Size = New-Object System.Drawing.Size(100, 20)
$form.Controls.Add($label)

$price = New-Object System.Windows.Forms.TextBox
$price.AccessibleName = 'Unit price'
$price.Location = New-Object System.Drawing.Point(130, 38)
$price.Size = New-Object System.Drawing.Size(240, 22)
$form.Controls.Add($price)

if ($OptionIn -eq 'menu') {
    # Out of sight: a ticked item in a menu, as many apps keep their settings.
    $menu = New-Object System.Windows.Forms.MenuStrip
    $options = New-Object System.Windows.Forms.ToolStripMenuItem('Options')
    $round = New-Object System.Windows.Forms.ToolStripMenuItem('Round to whole numbers')
    $round.CheckOnClick = $true
    $round.Checked = $true
    [void]$options.DropDownItems.Add($round)
    [void]$menu.Items.Add($options)
    $form.MainMenuStrip = $menu
    $form.Controls.Add($menu)
} else {
    # Placed away from the field, in an "Options" group, as settings usually are.
    $group = New-Object System.Windows.Forms.GroupBox
    $group.Text = 'Options'
    $group.Location = New-Object System.Drawing.Point(16, 120)
    $group.Size = New-Object System.Drawing.Size(360, 60)
    $form.Controls.Add($group)

    $round = New-Object System.Windows.Forms.CheckBox
    $round.Text = 'Round to whole numbers'
    $round.Checked = $true
    $round.Location = New-Object System.Drawing.Point(12, 24)
    $round.Size = New-Object System.Drawing.Size(300, 24)
    $group.Controls.Add($round)
}

$saved = New-Object System.Windows.Forms.Label
$saved.Text = 'Saved price: (none)'
$saved.Location = New-Object System.Drawing.Point(16, 200)
$saved.Size = New-Object System.Drawing.Size(360, 24)
$form.Controls.Add($saved)

$save = New-Object System.Windows.Forms.Button
$save.Text = 'Save'
$save.Location = New-Object System.Drawing.Point(16, 80)
$save.Size = New-Object System.Drawing.Size(100, 30)
$save.Add_Click({
    $value = 0.0
    if ([double]::TryParse($price.Text.Replace(',', ''), [ref]$value)) {
        if ($round.Checked) { $value = [math]::Round($value) }
        $saved.Text = 'Saved price: ' + $value.ToString('0.##', [System.Globalization.CultureInfo]::InvariantCulture)
    } else {
        $saved.Text = 'Saved price: (not a number)'
    }
})
$form.Controls.Add($save)

[void]$form.ShowDialog()
