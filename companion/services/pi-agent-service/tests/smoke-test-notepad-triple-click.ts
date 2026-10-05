/**
 * Smoke Test #8: Notepad — Bold via Triple-Click Selection
 *
 * Tests simulated triple-click (3 rapid clicks at same position):
 * 1. Open Notepad, new tab, type 2 lines
 * 2. Move cursor to first line
 * 3. Click 3 times rapidly at the same spot (= triple-click = select line)
 * 4. Click the Bold button
 *
 * Run: npx tsx tests/smoke-test-notepad-triple-click.ts
 */

// @ts-ignore
import { Desktop } from "@mediar-ai/terminator";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
    const d = new Desktop();
    console.log("=== Smoke Test #8: Notepad — Bold via Triple-Click ===\n");

    // Step 1: Open Notepad
    console.log("Step 1: Opening Notepad...");
    d.openApplication("Notepad", false, false);
    await sleep(1500);
    d.activateApplication("Notepad");
    await sleep(500);

    const apps = d.applications();
    const notepad = apps.find((a: any) => a.name()?.toLowerCase().includes("notepad"));
    if (!notepad) { console.error("  ✗ Notepad not found"); return; }
    console.log(`  ✓ Found: "${notepad.name()}"`);

    // Step 2: New tab
    console.log("\nStep 2: Opening new tab...");
    await notepad.pressKey("{Ctrl}n", { restoreFocus: false });
    await sleep(1000);
    console.log("  ✓ New tab opened");

    // Step 3: Type two lines
    console.log("\nStep 3: Typing two lines...");
    await notepad.typeText("This line should be bold\nThis line is normal", {
        clearBeforeTyping: false,
        restoreFocus: false,
    });
    await sleep(500);
    console.log("  ✓ Text typed");

    // Step 4: Move to start of first line
    console.log("\nStep 4: Moving cursor to first line...");
    await notepad.pressKey("{Ctrl}{Home}", { restoreFocus: false });
    await sleep(200);

    // Step 5: Triple-click to select the first line
    // Get the editor + bounds so we can click at exact same position
    console.log("\nStep 5: Triple-clicking to select first line...");
    const editor = await notepad.locator("role:Document || role:Edit || role:Group").first(5000);
    const bounds = editor.bounds();
    console.log(`  Editor bounds: x=${bounds.x}, y=${bounds.y}, w=${bounds.width}, h=${bounds.height}`);

    // Click position: center-left of editor, on first line
    const clickX = bounds.x + 50;  // 50px from left (in the middle of some word)
    const clickY = bounds.y + 12;  // 12px from top (middle of first line)
    console.log(`  Click position: (${clickX}, ${clickY})`);

    // Three rapid clicks using mouseClickAndHold + mouseRelease
    // This should register as triple-click in Windows
    console.log("  Click 1...");
    editor.mouseClickAndHold(clickX, clickY);
    editor.mouseRelease();

    await sleep(30); // Very short — must be < Windows double-click threshold (~500ms)

    console.log("  Click 2...");
    editor.mouseClickAndHold(clickX, clickY);
    editor.mouseRelease();

    await sleep(30);

    console.log("  Click 3...");
    editor.mouseClickAndHold(clickX, clickY);
    editor.mouseRelease();

    console.log("  ✓ Triple-click sent");
    await sleep(500); // Wait for selection to register

    // Step 6: Click Bold button
    console.log("\nStep 6: Clicking Bold button...");
    try {
        const boldBtn = await notepad.locator("role:ToggleButton|Bold").first(5000);
        console.log(`  Found: "${boldBtn.name()}", role: "${boldBtn.role()}"`);
        await boldBtn.click({ restoreFocus: false });
        console.log("  ✓ Clicked Bold button");
    } catch (e: any) {
        console.log(`  ⚠ Locator failed: ${e.message}`);
        console.log("  Falling back to Ctrl+B...");
        await notepad.pressKey("{Ctrl}b", { restoreFocus: false });
        console.log("  ✓ Used Ctrl+B fallback");
    }

    console.log("\n=== Smoke Test #8 Complete ===");
    console.log("→ Check Notepad: first line should be bold (selected via triple-click)");
}

main().catch((e) => { console.error("Fatal:", e); });
