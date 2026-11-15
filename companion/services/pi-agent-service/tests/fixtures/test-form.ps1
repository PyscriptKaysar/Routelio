# A small WinForms window with one of each kind of control the hands have to
# cope with. Smoke tests drive this instead of the user's real apps, so a test
# run can never type into someone's unsaved document.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests/fixtures/test-form.ps1
#
# The window title is "Routelio Test Form" (override with -Title). Close it to exit.

param([string]$Title = 'Routelio Test Form', [int]$X = 60)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$form = New-Object System.Windows.Forms.Form
$form.Text = $Title
$form.Size = New-Object System.Drawing.Size(460, 520)
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point($X, 60)

function Add-Label($text, $y) {
    $l = New-Object System.Windows.Forms.Label
    $l.Text = $text
    $l.Location = New-Object System.Drawing.Point(16, $y)
    $l.Size = New-Object System.Drawing.Size(120, 20)
    $form.Controls.Add($l)
}

Add-Label 'Customer name' 18
$name = New-Object System.Windows.Forms.TextBox
$name.AccessibleName = 'Customer name'
$name.Location = New-Object System.Drawing.Point(140, 16)
$name.Size = New-Object System.Drawing.Size(280, 22)
$form.Controls.Add($name)

Add-Label 'Invoice id' 50
$invoice = New-Object System.Windows.Forms.TextBox
$invoice.AccessibleName = 'Invoice id'
$invoice.Text = 'INV-0001'
$invoice.ReadOnly = $true
$invoice.Location = New-Object System.Drawing.Point(140, 48)
$invoice.Size = New-Object System.Drawing.Size(280, 22)
$form.Controls.Add($invoice)

$urgent = New-Object System.Windows.Forms.CheckBox
$urgent.Text = 'Urgent'
$urgent.Location = New-Object System.Drawing.Point(140, 80)
$form.Controls.Add($urgent)

Add-Label 'Category' 114
$category = New-Object System.Windows.Forms.ComboBox
$category.AccessibleName = 'Category'
$category.DropDownStyle = 'DropDownList'
[void]$category.Items.AddRange(@('Steel', 'Cement', 'Timber'))
$category.SelectedIndex = 0
$category.Location = New-Object System.Drawing.Point(140, 112)
$category.Size = New-Object System.Drawing.Size(280, 22)
$form.Controls.Add($category)

Add-Label 'Items' 146
$items = New-Object System.Windows.Forms.ListBox
$items.AccessibleName = 'Items'
[void]$items.Items.AddRange(@('Rebar 12mm', 'Rebar 16mm', 'Angle bar', 'Flat bar'))
$items.Location = New-Object System.Drawing.Point(140, 144)
$items.Size = New-Object System.Drawing.Size(280, 70)
$form.Controls.Add($items)

Add-Label 'Notes' 226
$notes = New-Object System.Windows.Forms.RichTextBox
$notes.AccessibleName = 'Notes'
$notes.Location = New-Object System.Drawing.Point(140, 224)
$notes.Size = New-Object System.Drawing.Size(280, 70)
$form.Controls.Add($notes)

$status = New-Object System.Windows.Forms.Label
$status.Text = 'Status: idle'
$status.Location = New-Object System.Drawing.Point(16, 420)
$status.Size = New-Object System.Drawing.Size(410, 40)
$form.Controls.Add($status)

function Add-Button($text, $x, $y, $onClick) {
    $b = New-Object System.Windows.Forms.Button
    $b.Text = $text
    $b.Location = New-Object System.Drawing.Point($x, $y)
    $b.Size = New-Object System.Drawing.Size(130, 30)
    if ($onClick) { $b.Add_Click($onClick) }
    $form.Controls.Add($b)
    return $b
}

# Works: the status line changes, so the action is verifiable.
[void](Add-Button 'Submit' 16 310 {
    $urgency = if ($urgent.Checked) { 'urgent' } else { 'normal' }
    $status.Text = "Status: submitted '$($name.Text)' / $($category.SelectedItem) / $urgency"
})

# Greyed out: must be refused, never clicked.
$dead = Add-Button 'Approve' 156 310 { $status.Text = 'Status: approved (this must never appear)' }
$dead.Enabled = $false

# Enabled, but has no handler: the click is delivered and nothing changes.
[void](Add-Button 'Does nothing' 296 310 $null)

# Opens a modal dialog: on Win32 the Invoke call blocks until it is closed.
[void](Add-Button 'Open dialog' 16 350 {
    [void][System.Windows.Forms.MessageBox]::Show($form, 'Confirm the invoice?', 'Routelio Test Dialog', 'OKCancel')
    $status.Text = 'Status: dialog closed'
})

[void](Add-Button 'Reset' 156 350 {
    $name.Text = ''
    $notes.Text = ''
    $urgent.Checked = $false
    $category.SelectedIndex = 0
    $items.ClearSelected()
    $status.Text = 'Status: idle'
})

[void]$form.ShowDialog()
