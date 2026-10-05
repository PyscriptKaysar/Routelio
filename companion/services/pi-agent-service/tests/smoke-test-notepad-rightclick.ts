/**
 * Smoke Test #9: Notepad — Right-Click Context Menu (Cut)
 *
 * Tests right-click context menu interaction:
 * 1. Open Notepad, new tab, type 2 lines
 * 2. Select the first line (Ctrl+Home → Shift+End)
 * 3. Right-click ON the selected text (using Desktop.clickAtBounds with precise coords)
 * 4. Click "Cut" in the context menu
 * 5. First line should be removed, only second line remains
 *
 * Run: npx tsx tests/smoke-test-notepad-rightclick.ts
 */

// @ts-ignore
import { Desktop } from "@mediar-ai/terminator";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
    const d = new Desktop();
    console.log("=== Smoke Test #9: Notepad — Right-Click + Cut ===\n");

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
    const line1 = "This line will be cut away";
    const line2 = "This line should remain";
    await notepad.typeText(line1 + "\n" + line2, {
        clearBeforeTyping: false,
        restoreFocus: false,
    });
    await sleep(500);
    console.log(`  ✓ Typed both lines`);

    // Step 4: Select first line
    console.log("\nStep 4: Selecting first line (Ctrl+Home → Shift+End)...");
    await notepad.pressKey("{Ctrl}{Home}", { restoreFocus: false });
    await sleep(200);
    await notepad.pressKey("{Shift}{End}", { restoreFocus: false });
    await sleep(300);
    console.log("  ✓ First line selected");

    // Step 5: Right-click ON the first line using Desktop.clickAtBounds
    // We use the editor bounds but click at the top (first line) with Right click
    console.log("\nStep 5: Right-clicking on selected text...");
    const editor = await notepad.locator("role:Document || role:Edit || role:Group").first(5000);
    const bounds = editor.bounds();
    console.log(`  Editor bounds: x=${bounds.x}, y=${bounds.y}, w=${bounds.width}, h=${bounds.height}`);

    // Click at top-left area of editor (where first line is), with Right click type
    // xPercentage=30 (middle-ish of text), yPercentage=5 (very top = first line)
    const result = d.clickAtBounds(
        bounds.x,       // x
        bounds.y,       // y
        bounds.width,   // width
        bounds.height,  // height
        30,             // xPercentage — 30% from left
        5,              // yPercentage — 5% from top (first line)
        "Right",        // clickType
        false,          // restoreCursor
    );
    console.log(`  ✓ Right-clicked at: (${result.x}, ${result.y})`);
    await sleep(1000); // Wait for context menu to fully appear

    // Step 6: Click "Cut" in the context menu
    console.log("\nStep 6: Looking for 'Cut' in context menu...");
    try {
        const cutItem = await notepad.locator("name:Cut").first(3000);
        console.log(`  Found: "${cutItem.name()}", role: "${cutItem.role()}"`);
        await cutItem.click({ restoreFocus: false });
        console.log("  ✓ Clicked Cut!");
    } catch (e: any) {
        console.log(`  ⚠ name:Cut failed: ${e.message}`);
        try {
            const cutItem2 = await notepad.locator("role:MenuItem|Cut").first(3000);
            console.log(`  Found: "${cutItem2.name()}", role: "${cutItem2.role()}"`);
            await cutItem2.click({ restoreFocus: false });
            console.log("  ✓ Clicked Cut via MenuItem|Cut");
        } catch (e2: any) {
            console.log(`  ⚠ MenuItem|Cut also failed: ${e2.message}`);
            console.log("  Falling back to Ctrl+X...");
            // Dismiss context menu first
            await notepad.pressKey("{Escape}", { restoreFocus: false });
            await sleep(200);
            await notepad.pressKey("{Ctrl}x", { restoreFocus: false });
            console.log("  ✓ Used Ctrl+X fallback");
        }
    }

    await sleep(500);

    console.log("\n=== Smoke Test #9 Complete ===");
    console.log(`→ Check Notepad: "${line1}" should be GONE`);
    console.log(`→ Only "${line2}" should remain`);
}

main().catch((e) => { console.error("Fatal:", e); });
