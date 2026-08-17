import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionData } from '@/lib/auth/session';
import { logger } from '@/lib/logger';

const createTaskSchema = z.object({
  title: z.string().min(1, 'Title is required'),
  priority: z.enum(['P1', 'P2', 'P3']).default('P2'),
  status: z.string().optional(),
  owner: z.string().optional(),
  due: z.string().optional(),
  project: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

interface TaskMetadata {
  effort?: 'quick' | 'focus' | 'heavy' | 'capital';
  [key: string]: unknown;
}

interface CreatedTask {
  id: string;
  title: string;
  priority: string;
  status?: string;
  owner?: string;
  due?: string;
  project?: string;
  metadata: TaskMetadata;
}

/**
 * POST /api/tasks/create
 *
 * Creates a new task in the COWORK_TRACKER.
 * Session required. Applies intake defaults (priority=P2, metadata.effort=focus if absent).
 *
 * Request body:
 * {
 *   "title": "Task title",
 *   "priority": "P1|P2|P3" (optional, defaults to P2),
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
 * - On server error: { success: false, error: "Internal server error" }
 */
export async function POST(req: Request): Promise<NextResponse> {
  try {
    const session = await getSessionData();
    if (!session) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const trackerUrl = process.env.COWORK_TRACKER_URL;
    const trackerKey = process.env.COWORK_TRACKER_SERVICE_ROLE_KEY;

    if (!trackerUrl || !trackerKey) {
      return NextResponse.json({
        success: false,
        error: 'COWORK_TRACKER not configured',
      });
    }

    const body = await req.json();
    const parsed = createTaskSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0].message },
        { status: 400 },
      );
    }

    const input = parsed.data;

    // Apply intake defaults: set effort to 'focus' if not provided
    const effortValue = input.metadata?.effort;
    const effort =
      effortValue &&
      typeof effortValue === 'string' &&
      ['quick', 'focus', 'heavy', 'capital'].includes(effortValue)
        ? (effortValue as 'quick' | 'focus' | 'heavy' | 'capital')
        : 'focus';

    const metadata: TaskMetadata = {
      ...(input.metadata || {}),
      effort,
    };

    const coworkClient = createClient(trackerUrl, trackerKey);

    const { data, error } = await coworkClient
      .from('tasks')
      .insert([
        {
          title: input.title,
          priority: input.priority,
          status: input.status || null,
          owner: input.owner || null,
          due: input.due || null,
          project: input.project || null,
          metadata,
        },
      ])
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
      logger.error('Failed to create task', { error });
      return NextResponse.json(
        { success: false, error: `Database error: ${error.message}` },
        { status: 500 },
      );
    }

    const task = data?.[0] as CreatedTask | undefined;

    if (!task) {
      return NextResponse.json(
        { success: false, error: 'Task creation returned no data' },
        { status: 500 },
      );
    }

    return NextResponse.json({
      success: true,
      task,
    });
  } catch (err) {
    logger.error('Error in /api/tasks/create', { error: err });
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
