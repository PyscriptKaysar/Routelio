/**
 * Type Text tool — type text into a UI element or the focused element
 *
 * Reason: Uses @mediar-ai/terminator to simulate keyboard input.
 * Can target a specific element by selector, or type into whatever is focused.
 * Supports clipboard paste for speed/accuracy with special characters.
 */

import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool, AgentToolResult } from "@mariozechner/pi-agent-core";
// @ts-ignore — Terminator is a CJS native module
import { Desktop } from "@mediar-ai/terminator";
import { getTargetedConfirmation, extractNameFromSelector } from "./screen-utils.js";

const TypeTextParams = Type.Object({
    text: Type.String({
        description: "The text to type.",
    }),
    selector: Type.Optional(
        Type.String({
            description:
                "Terminator selector of the element to type into. If omitted, types into the currently focused element. " +
                'Examples: "role:Edit", "name:Search && role:Edit", "role:Document".',
        }),
    ),
    windowName: Type.Optional(
        Type.String({
            description:
                "Window name to target. ALWAYS provide this so actions go to the correct app, not Routelio. " +
                "Use the app name from list_windows (e.g. 'Calculator', 'Notepad', 'Chrome').",
        }),
    ),
    useClipboard: Type.Optional(
        Type.Boolean({
            description:
                "If true, paste text via clipboard (faster, handles special characters). Default: false (simulates keystrokes).",
        }),
    ),
    clearFirst: Type.Optional(
        Type.Boolean({
            description:
                "If true, clear existing text before typing (Ctrl+A then type). Default: false.",
        }),
    ),
});

type TypeTextParams = Static<typeof TypeTextParams>;

interface TypeTextDetails {
    textLength: number;
    selector?: string;
    windowName?: string;
    useClipboard: boolean;
    clearFirst: boolean;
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

export const typeText: AgentTool<typeof TypeTextParams, TypeTextDetails> = {
    name: "type_text",
    label: "Type Text",
    description:
        "Type text into a UI element or the currently focused element. " +
        "If a selector is provided, the element will be found and focused first. " +
        "Use clearFirst to replace existing text. Use useClipboard for special characters or long text.",
    parameters: TypeTextParams,

    async execute(toolCallId, params, signal) {
        if (signal?.aborted) throw new Error("Operation aborted");

        const d = getDesktop();

        try {
            if (params.selector) {
                // Find the target element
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
                                    text: `Could not find window matching "${params.windowName}". Use list_windows to see available windows.`,
                                },
                            ],
                            details: {
                                textLength: params.text.length,
                                selector: params.selector,
                                windowName: params.windowName,
                                useClipboard: params.useClipboard ?? false,
                                clearFirst: params.clearFirst ?? false,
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
                const result = await element.typeText(params.text, {
                    clearBeforeTyping: params.clearFirst ?? false,
                    useClipboard: params.useClipboard ?? false,
                    highlightBeforeAction: false,
                    restoreFocus: false, // Keep focus on target app, don't steal back to Routelio
                });

                // Post-action confirmation
                await new Promise((r) => setTimeout(r, 300));
                const elementName = extractNameFromSelector(params.selector!);
                const confirmation = getTargetedConfirmation(params.windowName, elementName ?? undefined);

                const responseParts = [
                    `Typed ${params.text.length} characters into "${params.selector}".`,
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
                        textLength: params.text.length,
                        selector: params.selector,
                        windowName: params.windowName,
                        useClipboard: params.useClipboard ?? false,
                        clearFirst: params.clearFirst ?? false,
                        success: result.success ?? true,
                    },
                };
            } else {
                // No selector — type into the targeted or foreground application
                let targetApp: any;
                let appName = "";

                if (params.windowName) {
                    // Find and activate the specific app by name
                    const apps = d.applications();
                    targetApp = apps.find(
                        (a: any) =>
                            a
                                .name()
                                ?.toLowerCase()
                                .includes(params.windowName!.toLowerCase()),
                    );
                    if (!targetApp) {
                        return {
                            content: [
                                {
                                    type: "text" as const,
                                    text: `Could not find window matching "${params.windowName}". Use list_windows to see available windows.`,
                                },
                            ],
                            details: {
                                textLength: params.text.length,
                                windowName: params.windowName,
                                useClipboard: params.useClipboard ?? false,
                                clearFirst: params.clearFirst ?? false,
                                success: false,
                            },
                        };
                    }
                    appName = targetApp.name?.() ?? params.windowName;
                    // Activate the window to ensure it has focus before typing
                    try { d.activateApplication(params.windowName); } catch { }
                } else {
                    // Fallback: no windowName, no selector — use first app (risky)
                    const apps = d.applications();
                    if (apps.length === 0) {
                        return {
                            content: [{ type: "text" as const, text: "No applications found. Cannot type without a target. Provide a windowName." }],
                            details: { textLength: params.text.length, useClipboard: params.useClipboard ?? false, clearFirst: params.clearFirst ?? false, success: false },
                        };
                    }
                    targetApp = apps[0];
                    appName = targetApp.name?.() ?? "";
                }

                const result = await targetApp.typeText(params.text, {
                    clearBeforeTyping: params.clearFirst ?? false,
                    useClipboard: params.useClipboard ?? false,
                    highlightBeforeAction: false,
                    restoreFocus: false, // Keep focus on target app, don't steal back to Routelio
                });

                // Post-action confirmation
                await new Promise((r) => setTimeout(r, 300));
                const confirmation = getTargetedConfirmation(appName || undefined);

                const responseParts = [
                    `Typed ${params.text.length} characters into "${appName}".`,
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
                        textLength: params.text.length,
                        useClipboard: params.useClipboard ?? false,
                        clearFirst: params.clearFirst ?? false,
                        success: result.success ?? true,
                    },
                };
            }
        } catch (err: any) {
            return {
                content: [
                    {
                        type: "text" as const,
                        text: `Failed to type text: ${err.message}. Make sure the target element is focusable and can receive text input.`,
                    },
                ],
                details: {
                    textLength: params.text.length,
                    selector: params.selector,
                    windowName: params.windowName,
                    useClipboard: params.useClipboard ?? false,
                    clearFirst: params.clearFirst ?? false,
                    success: false,
                },
            };
        }
    },
};
