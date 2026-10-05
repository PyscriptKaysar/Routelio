/**
 * Smoke Test: Calculator 5 × 5
 *
 * Tests Terminator SDK directly (no LLM) to verify:
 * 1. Can open Calculator app
 * 2. Can click buttons reliably
 * 3. Can read the result
 *
 * Run: npx tsx src/smoke-test-calculator.ts
 */

// @ts-ignore — Terminator is a CJS native module
import { Desktop } from "@mediar-ai/terminator";

function sleep(ms: number) {
    return new Promise((r) => setTimeout(r, ms));
}

async function main() {
    const d = new Desktop();

    console.log("=== Smoke Test: Calculator 5 × 5 ===\n");

    // ─── Step 1: Open Calculator ───
    console.log("Step 1: Opening Calculator...");
    const t0 = Date.now();
    try {
        d.openApplication("Calculator", false, false);
        console.log(`  ✓ openApplication took ${Date.now() - t0}ms`);
    } catch (e: any) {
        console.error(`  ✗ Failed to open Calculator: ${e.message}`);
        process.exit(1);
    }

    // Wait for app to fully launch
    await sleep(1500);

    // Activate to ensure focus
    try {
        d.activateApplication("Calculator");
        console.log("  ✓ Calculator activated (focused)");
    } catch (e: any) {
        console.log(`  ⚠ activateApplication failed: ${e.message} (continuing...)`);
    }

    await sleep(500);

    // ─── Step 2: Find Calculator window ───
    console.log("\nStep 2: Finding Calculator window...");
    const apps = d.applications();
    const calcApp = apps.find(
        (a: any) => a.name()?.toLowerCase().includes("calc"),
    );

    if (!calcApp) {
        console.error("  ✗ Could not find Calculator in applications list");
        console.log("  Available apps:", apps.map((a: any) => a.name()).join(", "));
        process.exit(1);
    }
    console.log(`  ✓ Found: "${calcApp.name()}"`);

    // ─── Step 3: Click "5" ───
    console.log("\nStep 3: Clicking button '5'...");
    const t1 = Date.now();
    try {
        const btn5 = await calcApp.locator("name:Five").first(5000);
        const r1 = await btn5.click({ restoreFocus: false });
        console.log(`  ✓ Clicked '5' via ${r1.method} in ${Date.now() - t1}ms`);
    } catch (e: any) {
        console.error(`  ✗ Failed to click '5': ${e.message}`);
        process.exit(1);
    }

    await sleep(300);

    // ─── Step 4: Click "×" (Multiply) ───
    console.log("\nStep 4: Clicking '×' (Multiply)...");
    const t2 = Date.now();
    try {
        const btnMul = await calcApp.locator("name:Multiply by").first(5000);
        const r2 = await btnMul.click({ restoreFocus: false });
        console.log(`  ✓ Clicked '×' via ${r2.method} in ${Date.now() - t2}ms`);
    } catch (e: any) {
        console.error(`  ✗ Failed to click '×': ${e.message}`);
        // Try alternative name
        try {
            const btnMul2 = await calcApp.locator("name:Multiply").first(5000);
            const r2b = await btnMul2.click({ restoreFocus: false });
            console.log(`  ✓ Clicked 'Multiply' (alt name) via ${r2b.method} in ${Date.now() - t2}ms`);
        } catch (e2: any) {
            console.error(`  ✗ Also failed with alt name: ${e2.message}`);
            process.exit(1);
        }
    }

    await sleep(300);

    // ─── Step 5: Click "5" again ───
    console.log("\nStep 5: Clicking button '5' again...");
    const t3 = Date.now();
    try {
        const btn5b = await calcApp.locator("name:Five").first(5000);
        const r3 = await btn5b.click({ restoreFocus: false });
        console.log(`  ✓ Clicked '5' via ${r3.method} in ${Date.now() - t3}ms`);
    } catch (e: any) {
        console.error(`  ✗ Failed to click '5': ${e.message}`);
        process.exit(1);
    }

    await sleep(300);

    // ─── Step 6: Click "=" (Equals) ───
    console.log("\nStep 6: Clicking '=' (Equals)...");
    const t4 = Date.now();
    try {
        const btnEq = await calcApp.locator("name:Equals").first(5000);
        const r4 = await btnEq.click({ restoreFocus: false });
        console.log(`  ✓ Clicked '=' via ${r4.method} in ${Date.now() - t4}ms`);
    } catch (e: any) {
        console.error(`  ✗ Failed to click '=': ${e.message}`);
        process.exit(1);
    }

    await sleep(500);

    // ─── Step 7: Read the result ───
    console.log("\nStep 7: Reading result...");
    try {
        const display = await calcApp.locator("role:Text").first(5000);
        const displayName = display.name();
        const displayText = display.text(1);
        console.log(`  Display name: "${displayName}"`);
        console.log(`  Display text: "${displayText}"`);

        if (displayName?.includes("25") || displayText?.includes("25")) {
            console.log("\n🎉 SUCCESS: 5 × 5 = 25 ✓");
        } else {
            console.log(`\n⚠ UNEXPECTED: Expected "25" but got name="${displayName}" text="${displayText}"`);
        }
    } catch (e: any) {
        console.error(`  ✗ Failed to read display: ${e.message}`);
        // Try alternative: read from the automation ID
        try {
            const display2 = await calcApp.locator("name:Display is").first(5000);
            const display2Name = display2.name();
            const display2Text = display2.text(1);
            console.log(`  Alt display name: "${display2Name}"`);
            console
            console.log(`  Alt display name: "${display2Name}"`);
            console.log(`  Alt display value: "${display2Value}"`);
            
            if (display2Name?.includes("25") || display2Value?.includes("25")) {
                console.log("\n🎉 SUCCESS (alt): 5 × 5 = 25 ✓");
            }
        } catch {
            console.log("  Could not read display by any method");
        }
    }

    console.log("\n=== Smoke Test Complete ===");
}

main().catch((e) => {
    console.error("Fatal error:", e);
    process.exit(1);
});
