/**
 * Smoke Test #13: Browser — Open, Navigate, Click (Edge)
 *
 * Tests browser interaction using the same UIA approach as any desktop app:
 * 1. Open Microsoft Edge via openApplication
 * 2. Navigate to example.com using Ctrl+L → type URL → Enter
 * 3. Find and click a hyperlink on the page
 *
 * Reason: Browser interaction is just normal app automation.
 * Web elements appear as role:Hyperlink, role:Edit, etc. in the UIA tree.
 *
 * Run: npx tsx tests/smoke-test-browser-open-navigate-click.ts
 */

// @ts-ignore — Terminator is a CJS native module
import { Desktop } from "@mediar-ai/terminator";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
    const d = new Desktop();
    console.log("=== Smoke Test #13: Browser — Open, Navigate, Click ===\n");

    // ─── Step 1: Open Microsoft Edge ───
    // Reason: Open Edge the same way we open Calculator or Notepad.
    // StartApps name = "Microsoft Edge", AppID = "MSEdge"
    console.log("Step 1: Opening Microsoft Edge...");

    let edgeApp: any = null;

    // Reason: Check if Edge is already open first (avoids timeout on re-runs)
    const appsBefore = d.applications();
    edgeApp = appsBefore.find((a: any) => {
        const name = (a.name?.() ?? "").toLowerCase();
        return name.includes("edge");
    });

    if (edgeApp) {
        console.log(`  ✓ Edge already open: "${edgeApp.name?.()}"`);
    } else {
        // Reason: openApplication launches Edge but can't find its window afterwards
        // because Edge is multi-process (the launched PID ≠ the window-owning PID).
        // So we launch it, wait, then find it via applications() ourselves.
        console.log(`  Edge not open, launching...`);
        try {
            d.openApplication("Microsoft Edge", false, false);
        } catch (e: any) {
            // Reason: openApplication throws because it can't find the window,
            // but Edge DID launch. We ignore this error and find it ourselves.
            console.log(`  ⚠ openApplication threw (expected): ${e.message?.slice(0, 60)}`);
        }

        console.log("  Waiting 5s for Edge to start...");
        await sleep(5000);

        const appsAfter = d.applications();
        edgeApp = appsAfter.find((a: any) => {
            const name = (a.name?.() ?? "").toLowerCase();
            return name.includes("edge");
        });

        if (edgeApp) {
            console.log(`  ✓ Found Edge: "${edgeApp.name?.()}"`);
        }
    }

    if (!edgeApp) {
        console.error("  ✗ Could not open or find Microsoft Edge");
        process.exit(1);
    }

    // ─── Step 2: Navigate to example.com ───
    // Reason: Ctrl+L focuses the address bar — same as a human would do.
    // Then type the URL and press Enter.
    console.log("\nStep 2: Navigating to https://example.com...");
    try {
        await edgeApp.pressKey("{Ctrl}l", { restoreFocus: false });
        await sleep(500);

        await edgeApp.typeText("https://example.com", { restoreFocus: false, clearBeforeTyping: false });
        await sleep(300);

        await edgeApp.pressKey("{Return}", { restoreFocus: false });
        console.log("  ✓ Ctrl+L → typed URL → Enter");
    } catch (e: any) {
        console.error(`  ✗ Navigation failed: ${e.message}`);
        process.exit(1);
    }

    // Reason: Wait for page load + accessibility tree to build
    console.log("  Waiting 5s for page load...");
    await sleep(5000);

    // Verify page loaded by checking window title
    const appsNow = d.applications();
    edgeApp = appsNow.find((a: any) => {
        const name = (a.name?.() ?? "").toLowerCase();
        return name.includes("example") || name.includes("edge");
    });

    if (edgeApp) {
        const title = edgeApp.name?.() ?? "(unknown)";
        console.log(`  Window title: "${title}"`);
        if (title.toLowerCase().includes("example")) {
            console.log("  ✓ Page loaded");
        } else {
            console.log("  ⚠ Title doesn't contain 'example'");
        }
    }

    // ─── Step 3: Find and click the hyperlink ───
    // Reason: example.com has a "Learn more" link (role:Hyperlink in UIA)
    console.log("\nStep 3: Finding hyperlink on the page...");

    let link: any = null;
    try {
        link = await edgeApp.locator("role:Hyperlink").first(5000);
        if (link) {
            const name = link.name?.() ?? "(unknown)";
            const role = link.role?.() ?? "(unknown)";
            const bounds = link.bounds?.();
            console.log(`  ✓ Found: "${name}", role: "${role}"`);
            if (bounds) {
                console.log(`    bounds: x:${bounds.x}, y:${bounds.y}, w:${bounds.width}, h:${bounds.height}`);
            }
        }
    } catch (e: any) {
        console.log(`  ✗ role:Hyperlink failed: ${e.message?.slice(0, 80)}`);
    }

    if (!link) {
        console.error("  ✗ Could not find any hyperlink on the page");
        process.exit(1);
    }

    // Reason: invoke() triggers UIA InvokePattern — a programmatic activation
    // that bypasses screen coordinates entirely. This is immune to DPI scaling
    // issues (ClickablePoint returns wrong coords at 150% scaling).
    // Hyperlinks natively support InvokePattern.
    // For the agent: prefer invoke() for buttons/links, reserve click() for mouse-only targets.
    console.log("\nStep 3b: Invoking the link (via UIA InvokePattern)...");
    const titleBefore = edgeApp.name?.() ?? "";
    const t1 = Date.now();

    try {
        link.invoke({ restoreFocus: false });
        console.log(`  ✓ .invoke() completed in ${Date.now() - t1}ms`);
    } catch (e: any) {
        console.error(`  ✗ .invoke() failed: ${e.message?.slice(0, 80)}`);
    }

    // Wait for navigation
    console.log("  Waiting 3s for navigation...");
    await sleep(3000);

    // Check if title changed
    const appsAfterClick = d.applications();
    const edgeAfterClick = appsAfterClick.find((a: any) => {
        const name = (a.name?.() ?? "").toLowerCase();
        return name.includes("edge") || name.includes("iana") || name.includes("example");
    });

    const titleAfter = edgeAfterClick?.name?.() ?? "(unknown)";
    console.log(`  Title before: "${titleBefore}"`);
    console.log(`  Title after:  "${titleAfter}"`);

    if (titleAfter !== titleBefore) {
        console.log("  ✓ PASS: Navigation confirmed — title changed");
    } else {
        console.log("  ⚠ Title unchanged — invoke() may not have triggered navigation");
        console.log("  Check if the element supports InvokePattern");
    }

    console.log("\n=== Smoke Test #13 Complete ===");
    console.log("→ Edge is left open (not closing)");
}

main().catch((err) => {
    console.error("Fatal error:", err);
    process.exit(1);
});
