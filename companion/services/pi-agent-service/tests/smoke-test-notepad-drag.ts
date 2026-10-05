/**
 * Smoke Test #7: Notepad — Bold via Mouse Drag Selection
 *
 * Tests human-like mouse drag interaction:
 * 1. Open Notepad, new tab, type 2 lines
 * 2. Get bounds of the text editor area
 * 3. mouse_drag from start of first line to end to select it
 * 4. Click the Bold button
 *
 * Run: npx tsx tests/smoke-test-notepad-drag.ts
 */

// @ts-ignore
import { Desktop } from "@mediar-ai/terminator";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
    const d = new Desktop();
    console.log("=== Smoke Test #7: Notepad — Bold via Mouse Drag ===\n");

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
    const line1 = "This line should be bold";
    const line2 = "This line is normal";
    await notepad.typeText(line1 + "\n" + line2, {
        clearBeforeTyping: false,
        restoreFocus: false,
    });
    await sleep(500);
    console.log(`  ✓ Typed: "${line1}" and "${line2}"`);

    // Step 4: Get editor bounds to calculate drag coordinates
    console.log("\nStep 4: Finding text editor and getting bounds...");
    const editor = await notepad.locator("role:Document || role:Edit || role:Group").first(5000);
    const bounds = editor.bounds();
    console.log(`  Editor bounds: x=${bounds.x}, y=${bounds.y}, w=${bounds.width}, h=${bounds.height}`);

    // Calculate drag coordinates:
    // Start: top-left of editor + small offset for text start
    // End: far right on the same line (but stay on first line — not too far down)
    const startX = bounds.x + 5;           // 5px from left edge
    const startY = bounds.y + 12;          // ~12px from top (middle of first line)
    const endX = bounds.x + bounds.width - 20; // near right edge
    const endY = startY;                   // same Y = same line

    console.log(`  Drag from: (${startX}, ${startY}) → (${endX}, ${endY})`);

    // Step 5: Mouse drag to select first line
    console.log("\nStep 5: Mouse drag to select first line...");
    const t1 = Date.now();
    editor.mouseDrag(startX, startY, endX, endY);
    console.log(`  ✓ Dragged in ${Date.now() - t1}ms`);
    await sleep(300);

    // Step 6: Click Bold button
    console.log("\nStep 6: Clicking Bold button...");

    // Try #1: role:ToggleButton|Bold
    try {
        console.log("  Trying: role:ToggleButton|Bold ...");
        const boldBtn = await notepad.locator("role:ToggleButton|Bold").first(3000);
        console.log(`  ✓ Found: "${boldBtn.name()}", role: "${boldBtn.role()}"`);
        await boldBtn.click({ restoreFocus: false });
        console.log("  ✓ Clicked Bold button via ToggleButton|Bold");
    } catch (e: any) {
        console.log(`  ✗ Failed: ${e.message}`);

        // Try #2: role:Button|Bold  
        try {
            console.log("  Trying: role:Button|Bold ...");
            const boldBtn2 = await notepad.locator("role:Button|Bold").first(3000);
            console.log(`  ✓ Found: "${boldBtn2.name()}", role: "${boldBtn2.role()}"`);
            await boldBtn2.click({ restoreFocus: false });
            console.log("  ✓ Clicked Bold button via Button|Bold");
        } catch (e2: any) {
            console.log(`  ✗ Failed: ${e2.message}`);

            // Try #3: just name:Bold
            try {
                console.log("  Trying: name:Bold ...");
                const boldBtn3 = await notepad.locator("name:Bold").first(3000);
                console.log(`  ✓ Found: "${boldBtn3.name()}", role: "${boldBtn3.role()}"`);
                // Don't click — just see what it matches
                console.log("  (Not clicking name:Bold since it might be a tab)");
            } catch (e3: any) {
                console.log(`  ✗ name:Bold also failed: ${e3.message}`);
            }

            console.log("  Falling back to Ctrl+B...");
            await notepad.pressKey("{Ctrl}b", { restoreFocus: false });
            console.log("  ✓ Used Ctrl+B fallback");
        }
    }

    console.log("\n=== Smoke Test #7 Complete ===");
    console.log("→ Check Notepad: first line should be bold (selected via mouse drag)");
}

main().catch((e) => { console.error("Fatal:", e); });
