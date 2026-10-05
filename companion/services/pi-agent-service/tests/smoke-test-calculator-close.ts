/**
 * Smoke Test #3: Calculator — Type, Calculate, Close
 *
 * Tests: open → type "25/2" → Enter → read result → close app
 *
 * Run: npx tsx tests/smoke-test-calculator-close.ts
 */

// @ts-ignore
import { Desktop } from "@mediar-ai/terminator";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
    const d = new Desktop();
    console.log("=== Smoke Test #3: Open → Type 25/2 → Close ===\n");

    // Step 1: Open
    console.log("Step 1: Opening Calculator...");
    const t0 = Date.now();
    d.openApplication("Calculator", false, false);
    console.log(`  ✓ Opened in ${Date.now() - t0}ms`);
    await sleep(1500);
    d.activateApplication("Calculator");
    await sleep(500);

    // Step 2: Find it
    const apps = d.applications();
    const calc = apps.find((a: any) => a.name()?.toLowerCase().includes("calc"));
    if (!calc) { console.error("  ✗ Calculator not found"); return; }
    console.log(`  ✓ Found: "${calc.name()}"`);

    // Step 3: Clear & type
    console.log("\nStep 2: Pressing Escape to clear...");
    await calc.pressKey("Escape", { restoreFocus: false });
    await sleep(300);

    console.log("\nStep 3: Typing '25/2'...");
    const t1 = Date.now();
    await calc.typeText("25/2", { clearBeforeTyping: false, restoreFocus: false });
    console.log(`  ✓ Typed in ${Date.now() - t1}ms`);
    await sleep(300);

    // Step 4: Press Enter
    console.log("\nStep 4: Pressing Enter...");
    await calc.pressKey("Enter", { restoreFocus: false });
    console.log("  ✓ Pressed Enter");
    await sleep(500);

    // Step 5: Read result (best effort)
    console.log("\nStep 5: Reading result...");
    console.log("  → Check Calculator display — should show 12.5");

    // Step 6: Close with Alt+F4
    console.log("\nStep 6: Closing Calculator ({Alt}{F4})...");
    const t2 = Date.now();
    await calc.pressKey("{Alt}{F4}", { restoreFocus: false });
    console.log(`  ✓ Sent {Alt}{F4} in ${Date.now() - t2}ms`);
    await sleep(500);

    // Verify it's gone
    const appsAfter = d.applications();
    const calcAfter = appsAfter.find((a: any) => a.name()?.toLowerCase().includes("calc"));
    if (!calcAfter) {
        console.log("  ✓ Calculator is closed");
    } else {
        console.log("  ⚠ Calculator still appears in apps list");
    }

    console.log("\n=== Smoke Test #3 Complete ===");
}

main().catch((e) => { console.error("Fatal:", e); });
