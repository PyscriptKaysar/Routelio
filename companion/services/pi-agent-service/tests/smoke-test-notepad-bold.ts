/**
 * Smoke Test #5: Notepad — Open, New Tab, Type, Bold First Line
 *
 * Tests complex multi-step interaction:
 * 1. Open Notepad
 * 2. Open a new tab (Ctrl+N)
 * 3. Type two lines of text
 * 4. Select the first line (Ctrl+Home → Shift+End)
 * 5. Bold it (Ctrl+B)
 *
 * Run: npx tsx tests/smoke-test-notepad-bold.ts
 */

// @ts-ignore
import { Desktop } from "@mediar-ai/terminator";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
    const d = new Desktop();
    console.log("=== Smoke Test #5: Notepad — Bold First Line ===\n");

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
    console.log("\nStep 2: Opening new tab (Ctrl+N)...");
    await notepad.pressKey("{Ctrl}n", { restoreFocus: false });
    await sleep(1000);
    console.log("  ✓ New tab opened");

    // Step 3: Type two lines
    console.log("\nStep 3: Typing two lines...");
    const line1 = "This line should be bold";
    const line2 = "This line should be normal";
    const t1 = Date.now();
    await notepad.typeText(line1 + "\n" + line2, { clearBeforeTyping: false, restoreFocus: false });
    console.log(`  ✓ Typed in ${Date.now() - t1}ms`);
    await sleep(300);

    // Step 4: Select first line
    // Go to start of document
    console.log("\nStep 4: Selecting first line (Ctrl+Home → Shift+End)...");
    await notepad.pressKey("{Ctrl}{Home}", { restoreFocus: false });
    await sleep(200);
    // Select to end of line
    await notepad.pressKey("{Shift}{End}", { restoreFocus: false });
    await sleep(200);
    console.log("  ✓ First line selected");

    // Step 5: Bold it
    console.log("\nStep 5: Bolding selection (Ctrl+B)...");
    await notepad.pressKey("{Ctrl}b", { restoreFocus: false });
    await sleep(300);
    console.log("  ✓ Ctrl+B pressed");

    console.log("\n=== Smoke Test #5 Complete ===");
    console.log("→ Check Notepad: first line should be bold, second line normal");
}

main().catch((e) => { console.error("Fatal:", e); });
