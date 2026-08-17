import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getSessionData } from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import { z } from "zod";

const updateTaskSchema = z.object({
  id: z.string().min(1, "Task ID is required"),
  title: z.string().optional(),
  priority: z.enum(['P1', 'P2', 'P3']).optional(),
  status: z.string().optional(),
  owner: z.string().optional(),
  due: z.string().optional(),
  project: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

/**
 * PATCH /api/tasks/update
 *
 * Updates an existing task in the COWORK_TRACKER.
 * Session required. Only specified fields are updated.
 *
 * Request body:
 * {
 *   "id": "task-id",
 *   "title": "..." (optional),
 *   "priority": "P1|P2|P3" (optional),
 *   "status": "..." (optional),
 *   "owner": "..." (optional),
 *   "due": "..." (optional),
 *   "project": "..." (optional),
 *   "metadata": { "effort": "quick|focus|heavy|capital", ... } (optional)
 * }
 *
 * Response:
 * - On success: { success: true, task: {...} }
 * - On validation error: { success: false, error: "..." }
 * - On server error: { success: false, error: "..." }
 */
export async function PATCH(req: Request): Promise<NextResponse> {
  try {
    const session = await getSessionData();
    if (!session) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 },
      );
    }

    const trackerUrl = process.env.COWORK_TRACKER_URL;
    const trackerKey = process.env.COWORK_TRACKER_SERVICE_ROLE_KEY;

    if (!trackerUrl || !trackerKey) {
      return NextResponse.json({
        success: false,
        error: "COWORK_TRACKER not configured",
      });
    }

    const body = await req.json();
    const parsed = updateTaskSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0].message },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const { id, ...updates } = input;

    const coworkClient = createClient(trackerUrl, trackerKey);

    const { data, error } = await coworkClient
      .from("tasks")
      .update(updates)
      .eq("id", id)
      .select(`
        id,
        title,
        priority,
        status,
        owner,
        due,
        project,
        metadata
      `);

    if (error) {
      logger.error("Failed to update task", { error, id });
      return NextResponse.json(
        { success: false, error: `Database error: ${error.message}` },
        { status: 500 },
      );
    }

    const task = data?.[0];

    if (!task) {
      return NextResponse.json(
        { success: false, error: "Task not found or update returned no data" },
        { status: 404 },
      );
    }

    return NextResponse.json({
      success: true,
      task,
    });
  } catch (err) {
    logger.error("Error in /api/tasks/update", { error: err });
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 },
    );
  }
}
