/**
 * Click Element tool — click a UI element using Terminator SDK
 *
 * Reason: Uses @mediar-ai/terminator's locator API to find and click
 * elements by selector (name, role, etc.). The LLM constructs selectors
 * from the UIA tree it already sees via get_screen_context.
 */

import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool, AgentToolResult } from "@mariozechner/pi-agent-core";
// @ts-ignore — Terminator is a CJS native module, TS can't resolve types in ESM
import { Desktop } from "@mediar-ai/terminator";
import { getTargetedConfirmation, extractNameFromSelector } from "./screen-utils.js";

const ClickElementParams = Type.Object({
    selector: Type.String({
        description:
            'Terminator selector to find the element. Use "name:TEXT" to match by name, "role:ROLE" to match by role. ' +
            'Combine with "&&" for AND: "name:Save && role:Button". Use "||" for OR: "role:Button || role:MenuItem". ' +
            'Examples: "name:File", "name:Seven && role:Button", "role:MenuItem && name:Edit".',
    }),
    windowName: Type.Optional(
        Type.String({
            description:
                "Window name to scope the search to. If omitted, searches all windows. Use this when multiple windows have similar elements.",
        }),
    ),
    clickType: Type.Optional(
        Type.Union(
            [
                Type.Literal("left"),
                Type.Literal("double"),
                Type.Literal("right"),
            ],
            {
                description:
                    'Type of click: "left" (default), "double", or "right".',
            },
        ),
    ),
});

type ClickElementParams = Static<typeof ClickElementParams>;

interface ClickElementDetails {
    selector: string;
    windowName?: string;
    clickType: string;
    method: string;
    coordinates?: { x: number; y: number };
}

// Singleton Desktop instance — reused across all tool calls
let desktop: InstanceType<typeof Desktop> | null = null;
function getDesktop(): InstanceType<typeof Desktop> {
    if (!desktop) {
        desktop = new Desktop();
    }
    return desktop;
}

export const clickElement: AgentTool<
    typeof ClickElementParams,
    ClickElementDetails
> = {
    name: "click_element",
    label: "Click Element",
    description:
        "Click a UI element on the screen. First use get_screen_context to see what elements are available, " +
        "then construct a selector to target the element you want to click. " +
        'Common selectors: "name:Save" (by name), "role:Button && name:OK" (by role+name), "name:File && role:MenuItem" (menu items).',
    parameters: ClickElementParams,

    async execute(toolCallId, params, signal) {
        if (signal?.aborted) throw new Error("Operation aborted");

        const d = getDesktop();
        const clickTypeMap: Record<string, string> = {
            left: "Left",
            double: "Double",
            right: "Right",
        };
        const clickType = clickTypeMap[params.clickType ?? "left"] ?? "Left";

        try {
            // Find the target element — scope to window if provided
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
                            selector: params.selector,
                            windowName: params.windowName,
                            clickType,
                            method: "not_found",
                        },
                    };
                }
            } else {
                root = d;
            }

            // Locate and click
            const element = await root.locator(params.selector).first(5000);
            const result = await element.click({
                clickType,
                highlightBeforeAction: false,
            });

            const details: ClickElementDetails = {
                selector: params.selector,
                windowName: params.windowName,
                clickType,
                method: result.method ?? "unknown",
                coordinates: result.coordinates
                    ? { x: result.coordinates.x, y: result.coordinates.y }
                    : undefined,
            };

            // Brief delay then read UIA tree for confirmation
            await new Promise((r) => setTimeout(r, 300));
            const elementName = extractNameFromSelector(params.selector);
            const confirmation = getTargetedConfirmation(params.windowName, elementName ?? undefined);

            const responseParts = [
                `Clicked "${params.selector}" via ${details.method}${details.coordinates ? ` at (${details.coordinates.x}, ${details.coordinates.y})` : ""}.`,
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
                details,
            };
        } catch (err: any) {
            return {
                content: [
                    {
                        type: "text" as const,
                        text: `Failed to click "${params.selector}": ${err.message}. Try using get_screen_context to verify the element exists and check the selector.`,
                    },
                ],
                details: {
                    selector: params.selector,
                    windowName: params.windowName,
                    clickType,
                    method: "error",
                },
            };
        }
    },
};
