/**
 * Smoke Test #4: Notepad — Open, New Tab, Type
 *
 * Tests:
 * 1. Open Notepad
 * 2. Open a new tab (Ctrl+N)
 * 3. Type some text
 *
 * Run: npx tsx tests/smoke-test-notepad.ts
 */

// @ts-ignore
import { Desktop } from "@mediar-ai/terminator";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
    const d = new Desktop();
    console.log("=== Smoke Test #4: Notepad — Open, New Tab, Type ===\n");

    // Step 1: Open Notepad
    console.log("Step 1: Opening Notepad...");
    const t0 = Date.now();
    d.openApplication("Notepad", false, false);
    console.log(`  ✓ Opened in ${Date.now() - t0}ms`);
    await sleep(1500);
    d.activateApplication("Notepad");
    await sleep(500);

    // Step 2: Find Notepad
    const apps = d.applications();
    const notepad = apps.find((a: any) => a.name()?.toLowerCase().includes("notepad"));
    if (!notepad) { console.error("  ✗ Notepad not found"); return; }
    console.log(`  ✓ Found: "${notepad.name()}"`);

    // Step 3: Open new tab with Ctrl+N
    console.log("\nStep 2: Opening new tab ({Ctrl}n)...");
    const t1 = Date.now();
    await notepad.pressKey("{Ctrl}n", { restoreFocus: false });
    console.log(`  ✓ Pressed Ctrl+N in ${Date.now() - t1}ms`);
    await sleep(1000);

    // Step 4: Type some text
    console.log("\nStep 3: Typing text...");
    const text = "Hello from Terminator smoke test! 🚀\nThis is line 2.\nAnd line 3.";
    const t2 = Date.now();
    await notepad.typeText(text, { clearBeforeTyping: false, restoreFocus: false });
    console.log(`  ✓ Typed ${text.length} chars in ${Date.now() - t2}ms`);

    console.log("\n=== Smoke Test #4 Complete ===");
    console.log("→ Check Notepad: should have a new tab with the typed text");
}

main().catch((e) => { console.error("Fatal:", e); });
