/**
 * Press Key tool — press keyboard shortcuts and individual keys
 *
 * Reason: Uses @mediar-ai/terminator to simulate key presses.
 * Supports single keys (Enter, Tab, Escape) and combos (Ctrl+S, Alt+F4).
 * Can optionally focus a specific element first.
 */

import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool, AgentToolResult } from "@mariozechner/pi-agent-core";
// @ts-ignore — Terminator is a CJS native module
import { Desktop } from "@mediar-ai/terminator";
import { getTargetedConfirmation, extractNameFromSelector } from "./screen-utils.js";

const PressKeyParams = Type.Object({
    key: Type.String({
        description:
            "Key or key combination to press. " +
            'Single keys: "Enter", "Tab", "Escape", "Backspace", "Delete", "Space", "Up", "Down", "Left", "Right", "Home", "End", "F1"-"F12". ' +
            'Modifiers: "Ctrl+S", "Alt+F4", "Ctrl+A", "Ctrl+C", "Ctrl+V", "Ctrl+Z", "Shift+Tab", "Ctrl+Shift+S". ' +
            "Use + to combine modifiers with keys.",
    }),
    selector: Type.Optional(
        Type.String({
            description:
                "Terminator selector of the element to focus before pressing the key. If omitted, presses the key in the currently focused context.",
        }),
    ),
    windowName: Type.Optional(
        Type.String({
            description:
                "Window name to target. ALWAYS provide this so the key goes to the correct app. " +
                "Use the app name from list_windows.",
        }),
    ),
});

type PressKeyParams = Static<typeof PressKeyParams>;

interface PressKeyDetails {
    key: string;
    selector?: string;
    windowName?: string;
    success: boolean;
}

// Singleton Desktop instance
let desktop: InstanceType<typeof Desktop> | null = null;
function getDesktop(): InstanceType<typeof Desktop> {
    if (!desktop) {
        desktop = new Desktop();
    }
    return desktop;
}

export const pressKey: AgentTool<typeof PressKeyParams, PressKeyDetails> = {
    name: "press_key",
    label: "Press Key",
    description:
        "Press a key or keyboard shortcut. Use for navigation (Tab, Enter, Escape), " +
        "shortcuts (Ctrl+S to save, Ctrl+A to select all, Ctrl+C to copy, Ctrl+V to paste), " +
        "and special keys (F5 to refresh, Alt+F4 to close). " +
        "Optionally focus a specific element first by providing a selector.",
    parameters: PressKeyParams,

    async execute(toolCallId, params, signal) {
        if (signal?.aborted) throw new Error("Operation aborted");

        const d = getDesktop();

        try {
            if (params.selector) {
                // Focus a specific element first, then press key
                let root: any;
                if (params.windowName) {
                    const apps = d.applications();
                    root = apps.find(
                        (a: any) =>
                            a
                                .name()
                                ?.toLowerCase()
                                .includes(params.windowName!.toLowerCase()),
                    );
                    if (!root) {
                        return {
                            content: [
                                {
                                    type: "text" as const,
                                    text: `Could not find window matching "${params.windowName}".`,
                                },
                            ],
                            details: {
                                key: params.key,
                                selector: params.selector,
                                windowName: params.windowName,
                                success: false,
                            },
                        };
                    }
                } else {
                    root = d;
                }

                const element = await root
                    .locator(params.selector)
                    .first(5000);
                await element.pressKey(params.key, {
                    highlightBeforeAction: false,
                    restoreFocus: false, // Keep focus on target app
                });
            } else if (params.windowName) {
                // No selector but windowName provided — activate that app first
                try { d.activateApplication(params.windowName); } catch { }
                await new Promise((r) => setTimeout(r, 100));
                await d.pressKey(params.key);
            } else {
                // No selector, no windowName — press key globally (risky)
                await d.pressKey(params.key);
            }

            // Post-action confirmation
            await new Promise((r) => setTimeout(r, 300));
            const elementName = params.selector ? extractNameFromSelector(params.selector) : null;
            const confirmation = getTargetedConfirmation(params.windowName, elementName ?? undefined);

            const responseParts = [
                `Pressed "${params.key}"${params.selector ? ` on "${params.selector}"` : ""}.`,
            ];
            if (confirmation) {
                responseParts.push("", "Current screen state:", confirmation);
            }

            return {
                content: [
                    {
                        type: "text" as const,
                        text: responseParts.join("\n"),
                    },
                ],
                details: {
                    key: params.key,
                    selector: params.selector,
                    windowName: params.windowName,
                    success: true,
                },
            };
        } catch (err: any) {
            return {
                content: [
                    {
                        type: "text" as const,
                        text: `Failed to press "${params.key}": ${err.message}`,
                    },
                ],
                details: {
                    key: params.key,
                    selector: params.selector,
                    windowName: params.windowName,
                    success: false,
                },
            };
        }
    },
};
