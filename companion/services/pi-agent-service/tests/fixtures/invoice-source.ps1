# A read-only "source document": an invoice whose details have to be copied
# into the test form. Used by tests/e2e-data-entry.ts — the kind of work the
# action layer exists for, and nothing to do with Calculator.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests/fixtures/invoice-source.ps1
#
# The window title is "Routelio Invoice Source". Close it to exit.

param([int]$X = 620)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$form = New-Object System.Windows.Forms.Form
$form.Text = 'Routelio Invoice Source'
$form.Size = New-Object System.Drawing.Size(380, 300)
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point($X, 120)

$lines = @(
    'Invoice no: INV-20431',
    'Date: 14 Nov 2026',
    'Customer: Al Noor Trading',
    'Material: Cement',
    'Quantity: 35 bags',
    'Amount: 1,875.40',
    'Priority: URGENT'
)
$y = 16
foreach ($text in $lines) {
    $l = New-Object System.Windows.Forms.Label
    $l.Text = $text
    $l.Location = New-Object System.Drawing.Point(16, $y)
    $l.Size = New-Object System.Drawing.Size(340, 22)
    $form.Controls.Add($l)
    $y += 30
}

[void]$form.ShowDialog()
