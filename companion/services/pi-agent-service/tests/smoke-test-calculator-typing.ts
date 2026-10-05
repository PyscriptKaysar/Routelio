/**
 * Smoke Test #2: Calculator — Keyboard Typing
 *
 * Tests Terminator SDK typing & key press (no clicking, no LLM):
 * 1. Open Calculator
 * 2. Type "5*5" using keyboard
 * 3. Press Enter to get result
 * 4. Read the display
 *
 * This is the exact scenario that failed when the LLM tried it
 * (text went to Routelio instead of Calculator).
 *
 * Run: npx tsx tests/smoke-test-calculator-typing.ts
 */

// @ts-ignore — Terminator is a CJS native module
import { Desktop } from "@mediar-ai/terminator";

function sleep(ms: number) {
    return new Promise((r) => setTimeout(r, ms));
}

async function main() {
    const d = new Desktop();

    console.log("=== Smoke Test #2: Calculator Keyboard Typing ===\n");

    // ─── Step 1: Open Calculator ───
    console.log("Step 1: Opening Calculator...");
    const t0 = Date.now();
    try {
        d.openApplication("Calculator", false, false);
        console.log(`  ✓ openApplication took ${Date.now() - t0}ms`);
    } catch (e: any) {
        console.error(`  ✗ Failed: ${e.message}`);
        process.exit(1);
    }

    await sleep(1500);

    try {
        d.activateApplication("Calculator");
        console.log("  ✓ Calculator activated");
    } catch (e: any) {
        console.log(`  ⚠ activateApplication: ${e.message}`);
    }

    await sleep(500);

    // ─── Step 2: Find Calculator ───
    console.log("\nStep 2: Finding Calculator...");
    const apps = d.applications();
    const calcApp = apps.find(
        (a: any) => a.name()?.toLowerCase().includes("calc"),
    );

    if (!calcApp) {
        console.error("  ✗ Calculator not found");
        process.exit(1);
    }
    console.log(`  ✓ Found: "${calcApp.name()}"`);

    // ─── Step 3: Clear calculator first (press Escape) ───
    console.log("\nStep 3: Clearing calculator (Escape)...");
    try {
        await calcApp.pressKey("Escape", { restoreFocus: false });
        console.log("  ✓ Pressed Escape");
    } catch (e: any) {
        console.log(`  ⚠ Escape failed: ${e.message} (continuing...)`);
    }

    await sleep(300);

    // ─── Step 4: Type "5*5" ───
    console.log("\nStep 4: Typing '5*5' into Calculator...");
    const t1 = Date.now();
    try {
        // Use typeText with restoreFocus: false to keep focus on Calculator
        await calcApp.typeText("5*5", { clearBeforeTyping: false, restoreFocus: false });
        console.log(`  ✓ Typed '5*5' in ${Date.now() - t1}ms`);
    } catch (e: any) {
        console.error(`  ✗ Failed to type: ${e.message}`);
        process.exit(1);
    }

    await sleep(500);

    // ─── Step 5: Press Enter ───
    console.log("\nStep 5: Pressing Enter...");
    const t2 = Date.now();
    try {
        await calcApp.pressKey("Enter", { restoreFocus: false });
        console.log(`  ✓ Pressed Enter in ${Date.now() - t2}ms`);
    } catch (e: any) {
        console.error(`  ✗ Failed to press Enter: ${e.message}`);
        process.exit(1);
    }

    await sleep(500);

    // ─── Step 6: Read result ───
    console.log("\nStep 6: Reading result...");
    try {
        const display = await calcApp.locator("role:Text").first(5000);
        const displayName = display.name();
        const displayText = display.text(1);
        console.log(`  Display name: "${displayName}"`);
        console.log(`  Display text: "${displayText}"`);

        if (displayName?.includes("25") || displayText?.includes("25")) {
            console.log("\n🎉 SUCCESS: Typed 5*5 + Enter = 25 ✓");
        } else {
            console.log(`\n⚠ UNEXPECTED: Expected "25" but got name="${displayName}" text="${displayText}"`);
            console.log("  This might mean typing went to the wrong window!");
        }
    } catch (e: any) {
        console.error(`  ✗ Failed to read display: ${e.message}`);
    }

    console.log("\n=== Smoke Test #2 Complete ===");
}

main().catch((e) => {
    console.error("Fatal error:", e);
    process.exit(1);
});
