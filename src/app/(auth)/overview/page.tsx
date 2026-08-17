'use client';

import { useEffect, useState } from 'react';

interface TaskMetadata {
  effort?: 'quick' | 'focus' | 'heavy' | 'capital';
  [key: string]: unknown;
}

interface Task {
  id: string;
  title: string;
  priority?: 'P1' | 'P2' | 'P3';
  owner?: string;
  due?: string;
  legacy_source?: string;
  project?: string;
  status?: string;
  legacy_owner?: string;
  metadata?: TaskMetadata;
}

interface TasksData {
  configured: boolean;
  message?: string;
  tasks?: Task[];
}

type EffortFilter = 'quick' | 'focus' | 'heavy' | 'capital' | 'all';
type ViewMode = 'daily' | 'board' | 'three-bucket';

const EFFORT_OPTIONS: EffortFilter[] = ['quick', 'focus', 'heavy', 'capital', 'all'];

const EFFORT_COLORS = {
  quick: 'bg-green-900/40 text-green-300 border-green-700/50',
  focus: 'bg-blue-900/40 text-blue-300 border-blue-700/50',
  heavy: 'bg-orange-900/40 text-orange-300 border-orange-700/50',
  capital: 'bg-red-900/40 text-red-300 border-red-700/50',
};

const PRIORITY_COLORS = {
  P1: 'bg-red-900/40 text-red-300',
  P2: 'bg-yellow-900/40 text-yellow-300',
  P3: 'bg-neutral-700/40 text-neutral-300',
};

export default function OverviewPage() {
  const [tasksData, setTasksData] = useState<TasksData | null>(null);
  const [loading, setLoading] = useState(true);
  const [expandedLanes, setExpandedLanes] = useState<Record<string, boolean>>({
    waiting: true,
    loops: false,
    unsorted: false,
  });
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [effortFilter, setEffortFilter] = useState<EffortFilter>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('board');

  useEffect(() => {
    fetchTasks();
  }, []);

  const fetchTasks = async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/tasks/list');
      const data: TasksData = await res.json();
      setTasksData(data);
    } catch (err) {
      console.error('Failed to fetch tasks:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleAddTask = async () => {
    if (!newTaskTitle.trim()) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/tasks/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: newTaskTitle.trim() }),
      });

      if (res.ok) {
        setNewTaskTitle('');
        await fetchTasks();
      } else {
        console.error('Failed to create task:', await res.text());
      }
    } catch (err) {
      console.error('Error creating task:', err);
    } finally {
      setSubmitting(false);
    }
  };

  const toggleLane = (lane: string) => {
    setExpandedLanes((prev) => ({
      ...prev,
      [lane]: !prev[lane],
    }));
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#0a1628] p-6 text-neutral-300">
        <p>Loading tasks...</p>
      </div>
    );
  }

  if (!tasksData?.configured) {
    return (
      <div className="min-h-screen bg-[#0a1628] p-6">
        <div className="max-w-3xl">
          <h1 className="mb-4 text-2xl font-bold text-[#f5a623]">Overview</h1>
          <div className="rounded-lg border border-neutral-700 bg-neutral-800 p-6">
            <h2 className="font-semibold text-neutral-200">Not Configured</h2>
            <p className="mt-2 text-neutral-400">{tasksData?.message || 'Task tracker not configured'}</p>
            <p className="mt-4 text-sm text-neutral-500">
              To enable: add COWORK_TRACKER_URL and COWORK_TRACKER_SERVICE_ROLE_KEY env vars.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const tasks = tasksData.tasks || [];

  // Apply effort filter
  const filteredTasks = effortFilter === 'all'
    ? tasks
    : tasks.filter((t) => {
        const effort = t.metadata?.effort || 'focus';
        return effort === effortFilter;
      });

  // Calculate active tasks (status includes 'todo' or 'wip' pattern)
  const activeTasks = filteredTasks.filter((t) => {
    const status = t.status?.toLowerCase() || '';
    return status.includes('todo') || status.includes('wip') || status.includes('active');
  });

  // Three-bucket view organization
  const topPriority = filteredTasks.filter((t) => t.priority === 'P1');
  const easyKnockouts = filteredTasks.filter(
    (t) => t.priority !== 'P1' && t.metadata?.effort === 'quick'
  );
  const takesTimeEnergy = filteredTasks.filter(
    (t) => t.priority !== 'P1' && (t.metadata?.effort === 'focus' || t.metadata?.effort === 'heavy')
  );

  // Traditional board view
  const waitingOnYou = filteredTasks.filter((t) => t.owner && t.due);
  const loopsHandling = filteredTasks.filter((t) => t.legacy_source && t.legacy_source.includes('-loop'));
  const unsorted = filteredTasks.filter((t) => !t.owner && !t.due);

  waitingOnYou.sort((a, b) => {
    const dateA = a.due ? new Date(a.due).getTime() : Infinity;
    const dateB = b.due ? new Date(b.due).getTime() : Infinity;
    return dateA - dateB;
  });

  return (
    <div className="min-h-screen bg-[#0a1628] p-6 text-neutral-100">
      <div className="mx-auto max-w-6xl">
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-3xl font-bold text-[#f5a623]">Overview</h1>

          {/* View Mode Toggle */}
          <div className="flex gap-2">
            {(['board', 'three-bucket'] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => setViewMode(mode)}
                className={`rounded px-3 py-1 text-sm font-medium transition ${
                  viewMode === mode
                    ? 'bg-[#f5a623] text-neutral-900'
                    : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'
                }`}
              >
                {mode === 'board' ? 'Board' : 'Three Buckets'}
              </button>
            ))}
          </div>
        </div>

        {/* Effort Filter */}
        <div className="mb-6 flex flex-wrap gap-2 rounded-lg border border-neutral-700 bg-neutral-800/50 p-4">
          <span className="text-sm font-semibold text-neutral-300">Effort:</span>
          {EFFORT_OPTIONS.map((effort) => (
            <button
              key={effort}
              onClick={() => setEffortFilter(effort)}
              className={`rounded px-3 py-1 text-sm font-medium transition ${
                effortFilter === effort
                  ? 'bg-[#f5a623] text-neutral-900'
                  : 'bg-neutral-700 text-neutral-300 hover:bg-neutral-600'
              }`}
            >
              {effort === 'all' ? 'All' : effort}
            </button>
          ))}
        </div>

        {/* Daily-3 Advisory */}
        {activeTasks.length > 3 && (
          <div className="mb-6 rounded-lg border border-yellow-700/50 bg-yellow-900/20 p-4">
            <p className="text-sm text-yellow-300">
              <span className="font-semibold">HEADS UP:</span> You have {activeTasks.length} active tasks (recommend max 3).
              {easyKnockouts.filter((t) => {
                const status = t.status?.toLowerCase() || '';
                return status.includes('todo') || status.includes('wip');
              }).length > 0 && (
                <span className="ml-2">Consider clearing quick-tagged items first.</span>
              )}
            </p>
          </div>
        )}

        {/* Capture Box */}
        <div className="mb-8 flex gap-2 rounded-lg border border-neutral-700 bg-neutral-800 p-4">
          <input
            type="text"
            value={newTaskTitle}
            onChange={(e) => setNewTaskTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddTask();
            }}
            placeholder="Add a new task..."
            className="flex-1 bg-transparent px-3 py-2 text-neutral-200 placeholder-neutral-500 outline-none"
          />
          <button
            onClick={handleAddTask}
            disabled={submitting || !newTaskTitle.trim()}
            className="rounded bg-[#f5a623] px-4 py-2 font-semibold text-neutral-900 hover:bg-[#d48610] disabled:opacity-50"
          >
            Add Task
          </button>
        </div>

        {/* Render Based on View Mode */}
        {viewMode === 'three-bucket' ? (
          <div className="space-y-4">
            <ThreeBucketView
              topPriority={topPriority}
              easyKnockouts={easyKnockouts}
              takesTimeEnergy={takesTimeEnergy}
            />
          </div>
        ) : (
          <div className="space-y-4">
            <TaskLane
              title="WAITING ON YOU"
              count={waitingOnYou.length}
              expanded={expandedLanes.waiting}
              onToggle={() => toggleLane('waiting')}
              tasks={waitingOnYou}
              renderTask={(task) => <TaskCardContent task={task} />}
            />

            <TaskLane
              title="THE LOOPS ARE HANDLING"
              count={loopsHandling.length}
              expanded={expandedLanes.loops}
              onToggle={() => toggleLane('loops')}
              tasks={loopsHandling}
              renderTask={(task) => <TaskCardContent task={task} />}
            />

            <TaskLane
              title="UNSORTED"
              count={unsorted.length}
              expanded={expandedLanes.unsorted}
              onToggle={() => toggleLane('unsorted')}
              tasks={unsorted}
              renderTask={(task) => <TaskCardContent task={task} />}
            />
          </div>
        )}

        <div className="mt-8">
          <p className="text-sm text-neutral-500">
            Existing 4-tab widgets to be integrated below
          </p>
        </div>
      </div>
    </div>
  );
}

function TaskCardContent({ task }: { task: Task }) {
  const effort = task.metadata?.effort || 'focus';
  const priority = task.priority || 'P2';
  const isCapital = effort === 'capital';

  return (
    <div className="w-full">
      <div
        className={`rounded-lg border p-3 ${
          isCapital
            ? 'border-red-700/50 bg-red-900/20'
            : 'border-neutral-700 bg-neutral-900/50'
        }`}
      >
        {/* Capital Banner */}
        {isCapital && (
          <div className="mb-2 inline-block rounded bg-red-700 px-2 py-1 text-xs font-bold text-white">
            COSTS MONEY
          </div>
        )}

        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="flex-1 text-neutral-200">{task.title}</span>
            <div className="flex items-center gap-1">
              {/* Priority Dot */}
              <div
                className={`h-2 w-2 rounded-full ${
                  PRIORITY_COLORS[priority as keyof typeof PRIORITY_COLORS]
                }`}
              />
              {/* Effort Pill */}
              <span
                className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium border ${
                  EFFORT_COLORS[effort as keyof typeof EFFORT_COLORS]
                }`}
              >
                {effort}
              </span>
            </div>
          </div>

          {task.due && (
            <span className="text-xs text-neutral-500">
              Due: {new Date(task.due).toLocaleDateString()}
            </span>
          )}

          {task.legacy_source && (
            <span className="text-xs text-neutral-500">Source: {task.legacy_source}</span>
          )}
        </div>
      </div>
    </div>
  );
}

interface TaskLaneProps {
  title: string;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  tasks: Task[];
  renderTask: (task: Task) => React.ReactNode;
}

function TaskLane({ title, count, expanded, onToggle, tasks, renderTask }: TaskLaneProps) {
  return (
    <div className="overflow-hidden rounded-lg border border-neutral-700 bg-neutral-800">
      <button
        onClick={onToggle}
        className="flex w-full items-center gap-3 px-6 py-4 hover:bg-neutral-700/50"
      >
        <span className="text-lg text-neutral-400">{expanded ? '−' : '+'}</span>
        <span className="font-semibold text-neutral-100">{title}</span>
        <span className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded-full bg-neutral-700 text-sm text-neutral-300">
          {count}
        </span>
      </button>

      {expanded && tasks.length > 0 && (
        <div className="border-t border-neutral-700 bg-neutral-900/50 px-6 py-4">
          <div className="space-y-3">
            {tasks.map((task) => (
              <div key={task.id} className="flex items-start gap-3">
                <div className="mt-2 flex-shrink-0">
                  <div className="h-1.5 w-1.5 rounded-full bg-neutral-600" />
                </div>
                <div className="flex-1 text-sm">{renderTask(task)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {expanded && tasks.length === 0 && (
        <div className="border-t border-neutral-700 bg-neutral-900/50 px-6 py-4 text-center text-sm text-neutral-500">
          No tasks
        </div>
      )}
    </div>
  );
}

interface ThreeBucketViewProps {
  topPriority: Task[];
  easyKnockouts: Task[];
  takesTimeEnergy: Task[];
}

function ThreeBucketView({ topPriority, easyKnockouts, takesTimeEnergy }: ThreeBucketViewProps) {
  return (
    <>
      <div className="overflow-hidden rounded-lg border border-red-700/50 bg-red-900/10">
        <div className="flex items-center gap-3 px-6 py-4">
          <span className="font-semibold text-red-300">TOP PRIORITY</span>
          <span className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded-full bg-red-700/30 text-sm text-red-300">
            {topPriority.length}
          </span>
        </div>
        {topPriority.length > 0 ? (
          <div className="border-t border-red-700/30 bg-red-900/5 px-6 py-4">
            <div className="space-y-3">
              {topPriority.map((task) => (
                <div key={task.id} className="flex items-start gap-3">
                  <div className="mt-2 flex-shrink-0">
                    <div className="h-1.5 w-1.5 rounded-full bg-red-600" />
                  </div>
                  <div className="flex-1 text-sm">
                    <TaskCardContent task={task} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="border-t border-red-700/30 bg-red-900/5 px-6 py-4 text-center text-sm text-neutral-500">
            No P1 tasks
          </div>
        )}
      </div>

      <div className="overflow-hidden rounded-lg border border-green-700/50 bg-green-900/10">
        <div className="flex items-center gap-3 px-6 py-4">
          <span className="font-semibold text-green-300">EASY KNOCKOUTS</span>
          <span className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded-full bg-green-700/30 text-sm text-green-300">
            {easyKnockouts.length}
          </span>
        </div>
        {easyKnockouts.length > 0 ? (
          <div className="border-t border-green-700/30 bg-green-900/5 px-6 py-4">
            <div className="space-y-3">
              {easyKnockouts.map((task) => (
                <div key={task.id} className="flex items-start gap-3">
                  <div className="mt-2 flex-shrink-0">
                    <div className="h-1.5 w-1.5 rounded-full bg-green-600" />
                  </div>
                  <div className="flex-1 text-sm">
                    <TaskCardContent task={task} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="border-t border-green-700/30 bg-green-900/5 px-6 py-4 text-center text-sm text-neutral-500">
            No quick tasks
          </div>
        )}
      </div>

      <div className="overflow-hidden rounded-lg border border-orange-700/50 bg-orange-900/10">
        <div className="flex items-center gap-3 px-6 py-4">
          <span className="font-semibold text-orange-300">TAKES TIME+ENERGY</span>
          <span className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded-full bg-orange-700/30 text-sm text-orange-300">
            {takesTimeEnergy.length}
          </span>
        </div>
        {takesTimeEnergy.length > 0 ? (
          <div className="border-t border-orange-700/30 bg-orange-900/5 px-6 py-4">
            <div className="space-y-3">
              {takesTimeEnergy.map((task) => (
                <div key={task.id} className="flex items-start gap-3">
                  <div className="mt-2 flex-shrink-0">
                    <div className="h-1.5 w-1.5 rounded-full bg-orange-600" />
                  </div>
                  <div className="flex-1 text-sm">
                    <TaskCardContent task={task} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="border-t border-orange-700/30 bg-orange-900/5 px-6 py-4 text-center text-sm text-neutral-500">
            No focus/heavy tasks
          </div>
        )}
      </div>
    </>
  );
}
