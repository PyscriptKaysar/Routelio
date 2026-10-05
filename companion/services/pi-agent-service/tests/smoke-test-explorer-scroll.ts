/**
 * Smoke Test #10: File Explorer — Scroll
 *
 * Tests Terminator SDK scroll capability:
 * 1. Open File Explorer to C:\Windows (lots of files to scroll)
 * 2. Find the Explorer window via locator (not applications())
 * 3. Locate a scrollable element (file list pane)
 * 4. Scroll down
 * 5. Scroll back up
 *
 * Reason: File Explorer is hosted by explorer.exe shell process,
 * so desktop.applications() doesn't list it. We use window title locators instead.
 *
 * Run: npx tsx tests/smoke-test-explorer-scroll.ts
 */

// @ts-ignore — Terminator is a CJS native module
import { Desktop } from "@mediar-ai/terminator";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
    const d = new Desktop();
    console.log("=== Smoke Test #10: File Explorer — Scroll ===\n");

    // ─── Step 1: Open File Explorer to C:\Windows ───
    // Reason: C:\Windows has many files/folders, guaranteeing scrollable content
    console.log("Step 1: Opening File Explorer to C:\\Windows...");
    const t0 = Date.now();
    try {
        d.openApplication("explorer C:\\Windows", false, false);
        console.log(`  ✓ openApplication took ${Date.now() - t0}ms`);
    } catch (e: any) {
        console.error(`  ✗ Failed to open Explorer: ${e.message}`);
        // Fallback: try Win+E then navigate
        console.log("  Trying fallback: pressKey Win+E...");
        try {
            await d.pressKey("{Meta}e", { restoreFocus: false });
            console.log("  ✓ Pressed Win+E");
        } catch (e2: any) {
            console.error(`  ✗ Fallback also failed: ${e2.message}`);
            process.exit(1);
        }
    }

    // Wait for Explorer to fully open
    await sleep(3000);

    // ─── Step 2: Find the Explorer window ───
    // Reason: Explorer isn't listed by applications() — must use locator
    console.log("\nStep 2: Finding Explorer window...");

    let explorerWindow: any = null;

    // Try multiple window title patterns
    // Reason: Explorer window title varies — could be "Windows", "File Explorer", folder name, etc.
    const titlePatterns = [
        "name:Windows",
        "name:File Explorer",
        "name:Home",
        "name:Quick access",
    ];

    for (const pattern of titlePatterns) {
        try {
            console.log(`  Trying locator: "${pattern}"...`);
            explorerWindow = await d.locator(pattern).first(3000);
            if (explorerWindow) {
                const name = explorerWindow.name?.() ?? "(unknown)";
                const role = explorerWindow.role?.() ?? "(unknown)";
                console.log(`  ✓ Found window: "${name}", role: "${role}"`);
                break;
            }
        } catch (e: any) {
            console.log(`  ✗ "${pattern}" failed: ${e.message?.slice(0, 80)}`);
        }
    }

    if (!explorerWindow) {
        // Last resort: try to find any window with "Windows" in title via applications()
        console.log("  Trying applications() fallback...");
        const apps = d.applications();
        const explorer = apps.find((a: any) => {
            const name = a.name?.() ?? "";
            return name.includes("Windows") || name.includes("Explorer") || name.includes("Home");
        });
        if (explorer) {
            explorerWindow = explorer;
            console.log(`  ✓ Found via applications(): "${explorer.name?.()}"`);
        } else {
            console.error("  ✗ Could not find Explorer window by any method");
            console.log("  Available apps:", apps.map((a: any) => a.name?.()).join(", "));
            process.exit(1);
        }
    }

    // ─── Step 3: Locate a scrollable element ───
    // Reason: scroll() is on Element, not Desktop. We need to find the file list pane.
    console.log("\nStep 3: Finding scrollable element inside Explorer...");

    let scrollTarget: any = null;

    // Try to find the items view / list inside Explorer
    // Reason: The main content area in Explorer is typically a List or Group element
    const scrollLocators = [
        "role:List",
        "role:Group",
        "role:Pane",
    ];

    for (const loc of scrollLocators) {
        try {
            console.log(`  Trying: "${loc}"...`);
            scrollTarget = await explorerWindow.locator(loc).first(3000);
            if (scrollTarget) {
                const name = scrollTarget.name?.() ?? "(unknown)";
                const role = scrollTarget.role?.() ?? "(unknown)";
                console.log(`  ✓ Found: "${name}", role: "${role}"`);
                break;
            }
        } catch (e: any) {
            console.log(`  ✗ "${loc}" failed: ${e.message?.slice(0, 80)}`);
        }
    }

    // If no child element found, try scrolling on the window element itself
    // Reason: Terminator walks up to 7 levels looking for ScrollPattern
    if (!scrollTarget) {
        console.log("  ⚠ No specific scrollable child found, using window element itself");
        scrollTarget = explorerWindow;
    }

    // ─── Step 4: Scroll down ───
    // Reason: amount=1 (1 page down) is the right default for an agent —
    // scroll one screen at a time so the agent can "see" each page in the ReAct loop.
    console.log("\nStep 4: Scrolling DOWN (amount: 1)...");
    const t1 = Date.now();
    try {
        const result = await scrollTarget.scroll("down", 1, { restoreFocus: false });
        const elapsed = Date.now() - t1;
        console.log(`  ✓ Scroll down completed in ${elapsed}ms`);
        if (result?.success !== undefined) {
            console.log(`  Result: success=${result.success}`);
        }
    } catch (e: any) {
        console.error(`  ✗ Scroll down failed: ${e.message}`);
        console.log("  Trying key-based fallback: Page Down...");
        try {
            await scrollTarget.pressKey("{Page_Down}", { restoreFocus: false });
            console.log("  ✓ Pressed Page Down as fallback");
        } catch (e2: any) {
            console.error(`  ✗ Fallback also failed: ${e2.message}`);
        }
    }

    await sleep(1000);

    // ─── Step 5: Scroll down again ───
    console.log("\nStep 5: Scrolling DOWN again (amount: 1)...");
    const t2 = Date.now();
    try {
        const result = await scrollTarget.scroll("down", 1, { restoreFocus: false });
        console.log(`  ✓ Scroll down #2 completed in ${Date.now() - t2}ms`);
    } catch (e: any) {
        console.error(`  ✗ Scroll down #2 failed: ${e.message}`);
    }

    await sleep(1000);

    // ─── Step 6: Scroll back up ───
    console.log("\nStep 6: Scrolling UP (amount: 1)...");
    const t3 = Date.now();
    try {
        const result = await scrollTarget.scroll("up", 1, { restoreFocus: false });
        const elapsed = Date.now() - t3;
        console.log(`  ✓ Scroll up completed in ${elapsed}ms`);
        if (result?.success !== undefined) {
            console.log(`  Result: success=${result.success}`);
        }
    } catch (e: any) {
        console.error(`  ✗ Scroll up failed: ${e.message}`);
        console.log("  Trying key-based fallback: Page Up...");
        try {
            await scrollTarget.pressKey("{Page_Up}", { restoreFocus: false });
            console.log("  ✓ Pressed Page Up as fallback");
        } catch (e2: any) {
            console.error(`  ✗ Fallback also failed: ${e2.message}`);
        }
    }

    await sleep(1000);

    // ─── Step 7: Scroll back up again ───
    console.log("\nStep 7: Scrolling UP again (amount: 1)...");
    const t4 = Date.now();
    try {
        const result = await scrollTarget.scroll("up", 1, { restoreFocus: false });
        console.log(`  ✓ Scroll up #2 completed in ${Date.now() - t4}ms`);
        if (result?.success !== undefined) {
            console.log(`  Result: success=${result.success}`);
        }
    } catch (e: any) {
        console.error(`  ✗ Scroll up #2 failed: ${e.message}`);
    }

    console.log("\n=== Smoke Test #10 Complete ===");
    console.log("→ Check Explorer: should have scrolled down twice, then back up twice");
    console.log("→ If scroll didn't visually move, the ScrollPattern may not be exposed by Explorer");
}

main().catch((err) => {
    console.error("Fatal error:", err);
    process.exit(1);
});
