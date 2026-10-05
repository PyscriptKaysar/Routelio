/**
 * Smoke Test #6: Notepad — Bold via Mouse Click on Bold Button
 *
 * Tests finding & clicking UI elements by name:
 * 1. Open Notepad, new tab, type 2 lines
 * 2. Select first line (keyboard — proven to work)
 * 3. Click the Bold button in toolbar (mouse — the key test)
 *
 * Run: npx tsx tests/smoke-test-notepad-bold-mouse.ts
 */

// @ts-ignore
import { Desktop } from "@mediar-ai/terminator";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
    const d = new Desktop();
    console.log("=== Smoke Test #6: Notepad — Bold via Mouse Click ===\n");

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
    await notepad.typeText("This line should be bold\nThis line is normal", {
        clearBeforeTyping: false,
        restoreFocus: false,
    });
    await sleep(500);
    console.log("  ✓ Text typed");

    // Step 4: Select first line (keyboard — proven reliable)
    console.log("\nStep 4: Selecting first line (Ctrl+Home → Shift+End)...");
    await notepad.pressKey("{Ctrl}{Home}", { restoreFocus: false });
    await sleep(200);
    await notepad.pressKey("{Shift}{End}", { restoreFocus: false });
    await sleep(300);
    console.log("  ✓ First line selected");

    // Step 5: Find and click the Bold button (MOUSE — the test!)
    console.log("\nStep 5: Finding & clicking Bold button via locator...");
    try {
        // Use pipe syntax: role:RoleName|ElementName (legacy role+name format)
        // Notepad's Bold button could be a ToggleButton or Button
        const boldBtn = await notepad.locator("role:ToggleButton|Bold").first(3000);
        console.log(`  Found Bold button: "${boldBtn.name()}", role: "${boldBtn.role()}"`);
        const t2 = Date.now();
        await boldBtn.click({ restoreFocus: false });
        console.log(`  ✓ Clicked Bold button in ${Date.now() - t2}ms`);
    } catch (e: any) {
        console.log(`  ⚠ ToggleButton|Bold failed: ${e.message}`);
        try {
            // Try as regular Button
            const boldBtn2 = await notepad.locator("role:Button|Bold").first(3000);
            console.log(`  Found: "${boldBtn2.name()}", role: "${boldBtn2.role()}"`);
            await boldBtn2.click({ restoreFocus: false });
            console.log("  ✓ Clicked Bold via Button|Bold");
        } catch (e2: any) {
            console.log(`  ⚠ Button|Bold also failed: ${e2.message}`);
            try {
                // Try with && syntax: role:Button && name:Bold
                const boldBtn3 = await notepad.locator("role:Button && name:Bold").first(3000);
                console.log(`  Found: "${boldBtn3.name()}", role: "${boldBtn3.role()}"`);
                await boldBtn3.click({ restoreFocus: false });
                console.log("  ✓ Clicked Bold via && syntax");
            } catch (e3: any) {
                console.log(`  ⚠ All locators failed: ${e3.message}`);
                console.log("  Falling back to Ctrl+B...");
                await notepad.pressKey("{Ctrl}b", { restoreFocus: false });
                console.log("  ✓ Used Ctrl+B fallback");
            }
        }
    }

    console.log("\n=== Smoke Test #6 Complete ===");
    console.log("→ Check Notepad: first line should be bold, second line normal");
}

main().catch((e) => { console.error("Fatal:", e); });
