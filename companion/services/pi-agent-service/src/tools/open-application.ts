/**
 * Open Application tool — launch or activate a desktop application
 *
 * Reason: LLMs were trying Win key → type → Enter to open apps, which fails
 * because focus stays on Routelio. This tool uses Terminator's native
 * openApplication/activateApplication APIs which work reliably.
 */

import { Type, type Static } from "@sinclair/typebox";
import type { AgentTool, AgentToolResult } from "@mariozechner/pi-agent-core";
// @ts-ignore — Terminator is a CJS native module
import { Desktop } from "@mediar-ai/terminator";
import { getTargetedConfirmation } from "./screen-utils.js";

const OpenApplicationParams = Type.Object({
    name: Type.String({
        description:
            "Name of the application to open. Use common names like " +
            '"Calculator", "Notepad", "Chrome", "Microsoft Edge", "File Explorer", ' +
            '"Word", "Excel", "PowerPoint", "Terminal", "Settings". ' +
            "If the app is already running, it will be brought to the foreground.",
    }),
});

type OpenApplicationParams = Static<typeof OpenApplicationParams>;

interface OpenApplicationDetails {
    name: string;
    action: "opened" | "activated" | "error";
    windowName?: string;
}

// Singleton Desktop instance
let desktop: InstanceType<typeof Desktop> | null = null;
function getDesktop(): InstanceType<typeof Desktop> {
    if (!desktop) {
        desktop = new Desktop();
    }
    return desktop;
}

export const openApplication: AgentTool<typeof OpenApplicationParams, OpenApplicationDetails> = {
    name: "open_application",
    label: "Open Application",
    description:
        "Open or activate a desktop application. If the app is already running, " +
        "it will be brought to the foreground. Use this instead of trying to open " +
        "apps via keyboard shortcuts (Win key, etc.).",
    parameters: OpenApplicationParams,

    async execute(toolCallId, params, signal) {
        if (signal?.aborted) throw new Error("Operation aborted");

        const d = getDesktop();

        try {
            // Check if app is already running
            const apps = d.applications();
            const existing = apps.find(
                (a: any) =>
                    a
                        .name()
                        ?.toLowerCase()
                        .includes(params.name.toLowerCase()),
            );

            if (existing) {
                // App is running — activate (bring to foreground)
                d.activateApplication(params.name);

                // Brief delay so UIA tree refreshes
                await new Promise((r) => setTimeout(r, 500));
                const confirmation = getTargetedConfirmation(params.name);

                const responseParts = [
                    `"${params.name}" is already running — brought to foreground.`,
                ];
                if (confirmation) {
                    responseParts.push("", "Current screen state:", confirmation);
                }

                return {
                    content: [{ type: "text" as const, text: responseParts.join("\n") }],
                    details: {
                        name: params.name,
                        action: "activated",
                        windowName: existing.name?.() ?? undefined,
                    },
                };
            }

            // App is not running — open it
            const element = d.openApplication(params.name, false, false);

            // Activate to ensure it's in the foreground
            try {
                d.activateApplication(params.name);
            } catch {
                // Best-effort activation — app might need a moment to initialize
            }

            // Brief delay so the app finishes launching and UIA tree refreshes
            await new Promise((r) => setTimeout(r, 1000));
            const confirmation = getTargetedConfirmation(params.name);

            const responseParts = [
                `Opened "${params.name}" successfully.`,
            ];
            if (confirmation) {
                responseParts.push("", "Current screen state:", confirmation);
            }

            return {
                content: [{ type: "text" as const, text: responseParts.join("\n") }],
                details: {
                    name: params.name,
                    action: "opened",
                    windowName: element.name?.() ?? undefined,
                },
            };
        } catch (err: any) {
            return {
                content: [
                    {
                        type: "text" as const,
                        text: `Failed to open "${params.name}": ${err.message}. Make sure the application name is correct.`,
                    },
                ],
                details: {
                    name: params.name,
                    action: "error",
                },
            };
        }
    },
};
