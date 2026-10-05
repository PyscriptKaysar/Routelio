/**
 * Smoke Test #11: File Explorer Home Page — Scroll
 *
 * Tests Terminator SDK scroll on Explorer's default Home page:
 * 1. Open File Explorer (no path → lands on Home)
 * 2. Find the Explorer window via "Home" title
 * 3. Locate the main content area (not the left nav pane)
 * 4. Scroll down ×2, then up ×2 (amount=1 per scroll)
 *
 * Reason: Home page has a different UIA structure from folder views —
 * sections like Quick Access, Favorites, Recent. We need to confirm
 * scroll works on this layout too.
 *
 * Run: npx tsx tests/smoke-test-explorer-scroll-home.ts
 */

// @ts-ignore — Terminator is a CJS native module
import { Desktop } from "@mediar-ai/terminator";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
    const d = new Desktop();
    console.log("=== Smoke Test #11: File Explorer Home Page — Scroll ===\n");

    // ─── Step 1: Open File Explorer (default Home page) ───
    // Reason: No path arg → Explorer opens to its Home page by default
    console.log("Step 1: Opening File Explorer (Home page)...");
    const t0 = Date.now();
    try {
        d.openApplication("explorer", false, false);
        console.log(`  ✓ openApplication took ${Date.now() - t0}ms`);
    } catch (e: any) {
        console.error(`  ✗ Failed to open Explorer: ${e.message}`);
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
    // Reason: Home page window title is "Home" in Win11
    console.log("\nStep 2: Finding Explorer Home window...");

    let explorerWindow: any = null;

    const titlePatterns = [
        "name:Home",
        "name:File Explorer",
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
        console.error("  ✗ Could not find Explorer Home window by any method");
        const apps = d.applications();
        console.log("  Available apps:", apps.map((a: any) => a.name?.()).join(", "));
        process.exit(1);
    }

    // ─── Step 3: Locate the main content scrollable area ───
    // Reason: Home page has grouped sections (Quick Access, Favorites, Recent).
    // The main content area may be a List, Group, or Pane.
    // We try multiple locators to find the right middle-pane element.
    console.log("\nStep 3: Finding scrollable content area in Home page...");

    let scrollTarget: any = null;

    // Reason: Try specific content area names first, then generic roles.
    // "Items View" is the content area name in folder views — may also exist on Home.
    // "Home" as a Group is possible for the main content region.
    const scrollLocators = [
        { loc: "name:Items View", label: "Items View" },
        { loc: "role:List", label: "role:List" },
        { loc: "role:Group", label: "role:Group" },
        { loc: "role:Pane", label: "role:Pane" },
    ];

    for (const { loc, label } of scrollLocators) {
        try {
            console.log(`  Trying: "${label}"...`);
            const el = await explorerWindow.locator(loc).first(3000);
            if (el) {
                const name = el.name?.() ?? "(unknown)";
                const role = el.role?.() ?? "(unknown)";
                console.log(`  ✓ Found: "${name}", role: "${role}"`);
                scrollTarget = el;
                break;
            }
        } catch (e: any) {
            console.log(`  ✗ "${label}" failed: ${e.message?.slice(0, 80)}`);
        }
    }

    // Fallback: use the window element itself
    // Reason: Terminator walks up to 7 levels looking for ScrollPattern
    if (!scrollTarget) {
        console.log("  ⚠ No specific scrollable child found, using window element itself");
        scrollTarget = explorerWindow;
    }

    // ─── Step 4: Scroll down ───
    // Reason: amount=1 → one page down, recommended agent default
    console.log("\nStep 4: Scrolling DOWN (amount: 1)...");
    const t1 = Date.now();
    try {
        const result = await scrollTarget.scroll("down", 1, { restoreFocus: false });
        console.log(`  ✓ Scroll down completed in ${Date.now() - t1}ms`);
        if (result?.success !== undefined) {
            console.log(`  Result: success=${result.success}`);
        }
    } catch (e: any) {
        console.error(`  ✗ Scroll down failed: ${e.message}`);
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

    // ─── Step 6: Scroll up ───
    console.log("\nStep 6: Scrolling UP (amount: 1)...");
    const t3 = Date.now();
    try {
        const result = await scrollTarget.scroll("up", 1, { restoreFocus: false });
        console.log(`  ✓ Scroll up completed in ${Date.now() - t3}ms`);
        if (result?.success !== undefined) {
            console.log(`  Result: success=${result.success}`);
        }
    } catch (e: any) {
        console.error(`  ✗ Scroll up failed: ${e.message}`);
    }

    await sleep(1000);

    // ─── Step 7: Scroll up again ───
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

    console.log("\n=== Smoke Test #11 Complete ===");
    console.log("→ Check Explorer Home: should have scrolled down twice, then back up twice");
    console.log("→ The main content area (Quick Access / Recent) should have moved, NOT the left nav pane");
}

main().catch((err) => {
    console.error("Fatal error:", err);
    process.exit(1);
});
