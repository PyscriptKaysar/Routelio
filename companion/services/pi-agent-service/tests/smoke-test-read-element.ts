/**
 * Smoke Test #12: Read Element Text / Value
 *
 * Tests Terminator SDK's element reading methods:
 * - .name()       → accessibility name (label/display text)
 * - .text(depth)  → recursive text from element + children
 * - .getValue()   → ValuePattern value (for editable inputs)
 * - .attributes() → full attribute snapshot
 *
 * Part A: Calculator — read-only display (name works, getValue likely null)
 * Part B: Notepad   — editable text field (getValue works)
 *
 * Run: npx tsx tests/smoke-test-read-element.ts
 */

// @ts-ignore — Terminator is a CJS native module
import { Desktop } from "@mediar-ai/terminator";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
    const d = new Desktop();
    console.log("=== Smoke Test #12: Read Element Text / Value ===\n");

    // ══════════════════════════════════════════════════════
    // PART A: Calculator — read-only display
    // ══════════════════════════════════════════════════════
    console.log("──── Part A: Calculator ────\n");

    // ─── A1: Open Calculator ───
    console.log("A1: Opening Calculator...");
    const apps = d.applications();
    let calcApp = apps.find((a: any) => {
        const name = a.name?.() ?? "";
        return name.toLowerCase().includes("calculator");
    });

    if (!calcApp) {
        d.openApplication("calc", false, false);
        await sleep(3000);
        const appsAfter = d.applications();
        calcApp = appsAfter.find((a: any) => {
            const name = a.name?.() ?? "";
            return name.toLowerCase().includes("calculator");
        });
    }

    if (!calcApp) {
        console.error("  ✗ Could not find Calculator");
        process.exit(1);
    }
    console.log(`  ✓ Found: "${calcApp.name?.()}"`);

    // ─── A2: Type 5*5 and press Enter ───
    console.log("\nA2: Typing 5*5 and pressing Enter...");
    try {
        // Reason: Clear any previous calculation first
        await calcApp.pressKey("{Escape}", { restoreFocus: false });
        await sleep(300);
        await calcApp.typeText("5*5", { restoreFocus: false, clearBeforeTyping: false });
        await sleep(300);
        await calcApp.pressKey("{Return}", { restoreFocus: false });
        await sleep(1000);
        console.log("  ✓ Typed 5*5 and pressed Enter");
    } catch (e: any) {
        console.error(`  ✗ Failed: ${e.message}`);
        process.exit(1);
    }

    // ─── A3: Find the display element ───
    // Reason: Calculator has multiple role:Text elements — the result display
    // is named "Display is <value>". We try a name-based locator first.
    console.log("\nA3: Finding Calculator display element...");
    let display: any = null;

    const displayLocators = [
        "name:Display is",
        "name:CalculatorResults",
    ];

    for (const loc of displayLocators) {
        try {
            console.log(`  Trying: "${loc}"...`);
            display = await calcApp.locator(loc).first(3000);
            if (display) {
                const name = display.name?.() ?? "(unknown)";
                const role = display.role?.() ?? "(unknown)";
                console.log(`  ✓ Found: "${name}", role: "${role}"`);
                break;
            }
        } catch (e: any) {
            console.log(`  ✗ "${loc}" failed: ${e.message?.slice(0, 80)}`);
        }
    }

    // Fallback: get all Text elements and find the one with "Display" in name
    if (!display) {
        console.log("  Trying fallback: enumerate all role:Text elements...");
        try {
            const allText = await calcApp.locator("role:Text").all(5000);
            console.log(`  Found ${allText.length} Text elements:`);
            for (const el of allText) {
                const n = el.name?.() ?? "(unnamed)";
                console.log(`    - "${n}"`);
                if (n.toLowerCase().includes("display")) {
                    display = el;
                    console.log(`  ✓ Using: "${n}"`);
                    break;
                }
            }
        } catch (e: any) {
            console.log(`  ✗ Enumerate failed: ${e.message?.slice(0, 80)}`);
        }
    }

    if (!display) {
        console.error("  ✗ Could not find Calculator display element");
        process.exit(1);
    }

    // ─── A4: Read using all methods ───
    console.log("\nA4: Reading Calculator display with all methods...\n");

    // .name()
    let nameResult: string | null = null;
    try {
        nameResult = display.name?.() ?? null;
        console.log(`  .name()       → "${nameResult}"`);
    } catch (e: any) {
        console.log(`  .name()       → ERROR: ${e.message?.slice(0, 60)}`);
    }

    // .text(1)
    let textResult: string | null = null;
    try {
        textResult = display.text?.(1) ?? null;
        console.log(`  .text(1)      → "${textResult}"`);
    } catch (e: any) {
        console.log(`  .text(1)      → ERROR: ${e.message?.slice(0, 60)}`);
    }

    // .getValue()
    let getValueResult: string | null = null;
    try {
        getValueResult = display.getValue?.() ?? null;
        console.log(`  .getValue()   → ${getValueResult === null ? "null" : `"${getValueResult}"`}`);
    } catch (e: any) {
        console.log(`  .getValue()   → ERROR: ${e.message?.slice(0, 60)}`);
    }

    // .attributes()
    try {
        const attrs = display.attributes?.();
        console.log(`  .attributes() → ${JSON.stringify(attrs, null, 4)}`);
    } catch (e: any) {
        console.log(`  .attributes() → ERROR: ${e.message?.slice(0, 60)}`);
    }

    // Verify name contains expected result
    if (nameResult && nameResult.includes("25")) {
        console.log("\n  ✓ PASS: Calculator display shows result containing '25'");
    } else {
        console.log(`\n  ⚠ UNEXPECTED: expected '25' in name, got "${nameResult}"`);
    }

    // ══════════════════════════════════════════════════════
    // PART B: Notepad — editable text field
    // ══════════════════════════════════════════════════════
    console.log("\n\n──── Part B: Notepad ────\n");

    const testText = "Hello from smoke test #12";

    // ─── B1: Open Notepad ───
    console.log("B1: Opening Notepad...");
    let notepadApp = apps.find((a: any) => {
        const name = a.name?.() ?? "";
        return name.toLowerCase().includes("notepad");
    });

    if (!notepadApp) {
        d.openApplication("notepad", false, false);
        await sleep(3000);
        const appsAfter = d.applications();
        notepadApp = appsAfter.find((a: any) => {
            const name = a.name?.() ?? "";
            return name.toLowerCase().includes("notepad");
        });
    }

    if (!notepadApp) {
        console.error("  ✗ Could not find Notepad");
        process.exit(1);
    }
    console.log(`  ✓ Found: "${notepadApp.name?.()}"`);

    // ─── B2: Open new tab and type text ───
    // Reason: New tab ensures a clean slate
    console.log("\nB2: Opening new tab and typing text...");
    try {
        await notepadApp.pressKey("{Ctrl}n", { restoreFocus: false });
        await sleep(1000);
        await notepadApp.typeText(testText, { restoreFocus: false, clearBeforeTyping: false });
        await sleep(500);
        console.log(`  ✓ Typed: "${testText}"`);
    } catch (e: any) {
        console.error(`  ✗ Failed: ${e.message}`);
        process.exit(1);
    }

    // ─── B3: Find the text editor element ───
    console.log("\nB3: Finding Notepad text editor element...");
    let editor: any = null;

    // Reason: Notepad's editor could be role:Edit or role:Document depending on Win version
    const editorLocators = [
        "role:Document",
        "role:Edit",
        "role:Text",
    ];

    for (const loc of editorLocators) {
        try {
            console.log(`  Trying: "${loc}"...`);
            editor = await notepadApp.locator(loc).first(3000);
            if (editor) {
                const name = editor.name?.() ?? "(unknown)";
                const role = editor.role?.() ?? "(unknown)";
                console.log(`  ✓ Found: "${name}", role: "${role}"`);
                break;
            }
        } catch (e: any) {
            console.log(`  ✗ "${loc}" failed: ${e.message?.slice(0, 80)}`);
        }
    }

    if (!editor) {
        console.error("  ✗ Could not find text editor element");
        process.exit(1);
    }

    // ─── B4: Read using all methods ───
    console.log("\nB4: Reading Notepad editor with all methods...\n");

    // .name()
    let npNameResult: string | null = null;
    try {
        npNameResult = editor.name?.() ?? null;
        console.log(`  .name()       → ${npNameResult === null ? "null" : `"${npNameResult}"`}`);
    } catch (e: any) {
        console.log(`  .name()       → ERROR: ${e.message?.slice(0, 60)}`);
    }

    // .text(1)
    let npTextResult: string | null = null;
    try {
        npTextResult = editor.text?.(1) ?? null;
        console.log(`  .text(1)      → ${npTextResult === null ? "null" : `"${npTextResult}"`}`);
    } catch (e: any) {
        console.log(`  .text(1)      → ERROR: ${e.message?.slice(0, 60)}`);
    }

    // .text(3) — deeper recursion
    let npTextDeep: string | null = null;
    try {
        npTextDeep = editor.text?.(3) ?? null;
        console.log(`  .text(3)      → ${npTextDeep === null ? "null" : `"${npTextDeep}"`}`);
    } catch (e: any) {
        console.log(`  .text(3)      → ERROR: ${e.message?.slice(0, 60)}`);
    }

    // .getValue()
    let npGetValue: string | null = null;
    try {
        npGetValue = editor.getValue?.() ?? null;
        console.log(`  .getValue()   → ${npGetValue === null ? "null" : `"${npGetValue}"`}`);
    } catch (e: any) {
        console.log(`  .getValue()   → ERROR: ${e.message?.slice(0, 60)}`);
    }

    // .attributes()
    try {
        const attrs = editor.attributes?.();
        console.log(`  .attributes() → ${JSON.stringify(attrs, null, 4)}`);
    } catch (e: any) {
        console.log(`  .attributes() → ERROR: ${e.message?.slice(0, 60)}`);
    }

    // Verify we can read the typed text back
    const allResults = [npNameResult, npTextResult, npTextDeep, npGetValue];
    const found = allResults.find((r) => r && r.includes(testText));
    if (found) {
        console.log(`\n  ✓ PASS: Found typed text "${testText}" in one of the read methods`);
    } else {
        console.log(`\n  ⚠ UNEXPECTED: could not find "${testText}" in any read method`);
        console.log("  All results:", allResults);
    }

    // ══════════════════════════════════════════════════════
    // SUMMARY TABLE
    // ══════════════════════════════════════════════════════
    console.log("\n\n──── Summary: Read Method Comparison ────\n");
    console.log("  Method        | Calculator (role:Text) | Notepad (editable)");
    console.log("  ------------- | ---------------------- | ------------------");
    console.log(`  .name()       | ${fmtVal(nameResult, 22)} | ${fmtVal(npNameResult)}`);
    console.log(`  .text(1)      | ${fmtVal(textResult, 22)} | ${fmtVal(npTextResult)}`);
    console.log(`  .getValue()   | ${fmtVal(getValueResult, 22)} | ${fmtVal(npGetValue)}`);

    console.log("\n=== Smoke Test #12 Complete ===");
}

/** Format a value for the summary table, truncating to maxLen */
function fmtVal(v: string | null, maxLen = 30): string {
    if (v === null || v === undefined) return "null";
    if (v === "") return '""';
    const s = `"${v}"`;
    return s.length > maxLen ? s.slice(0, maxLen - 3) + '..."' : s;
}

main().catch((err) => {
    console.error("Fatal error:", err);
    process.exit(1);
});
