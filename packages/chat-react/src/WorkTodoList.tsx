import {
  CheckCircle2,
  Circle,
  CircleSlash,
  CircleX,
  LoaderCircle,
} from "lucide-react";
import {
  detectToolPresentationLocale,
  type ChatWorkRailLabels,
  type WorkTodoSummary,
} from "@personai/agent-ui-chat-core";

function cx(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(" ");
}

function isChineseLocale(labels?: ChatWorkRailLabels, locale?: string) {
  const detected = detectToolPresentationLocale(locale, [
    labels?.ariaLabel,
    labels?.thinking,
    labels?.preparing,
    labels?.responding,
  ]);
  return detected.toLowerCase().startsWith("zh");
}

function formatTodoSteps(summary: WorkTodoSummary, labels?: ChatWorkRailLabels, locale?: string) {
  if (labels?.todoSteps) return labels.todoSteps(summary.completed, summary.total);
  return isChineseLocale(labels, locale)
    ? `${summary.completed}/${summary.total} 步`
    : `${summary.completed}/${summary.total} steps`;
}

function resolveTodoTitle(labels?: ChatWorkRailLabels, locale?: string) {
  if (labels?.todoTitle) return labels.todoTitle;
  return isChineseLocale(labels, locale) ? "待办步骤" : "Task steps";
}

function TodoProgressRing({
  completed,
  total,
  active = false,
}: {
  completed: number;
  total: number;
  active?: boolean;
}) {
  if (total > 0 && completed >= total) {
    return <CheckCircle2 size={14} className="ef-chat__todo-ring-done" aria-hidden="true" />;
  }
  const radius = 5.25;
  const circumference = 2 * Math.PI * radius;
  const ratio = total > 0 ? Math.max(0, Math.min(1, completed / total)) : 0;
  const dashOffset = circumference * (1 - ratio);
  return (
    <svg
      className={cx("ef-chat__todo-ring", active && "ef-chat__todo-ring--active")}
      width="14"
      height="14"
      viewBox="0 0 14 14"
      aria-hidden="true"
    >
      <circle
        className="ef-chat__todo-ring-track"
        cx="7"
        cy="7"
        r={radius}
        fill="none"
        strokeWidth="1.6"
      />
      {ratio > 0 ? (
        <circle
          className="ef-chat__todo-ring-fill"
          cx="7"
          cy="7"
          r={radius}
          fill="none"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          transform="rotate(-90 7 7)"
        />
      ) : null}
    </svg>
  );
}

export function WorkTodoSummaryButton({
  summary,
  expanded,
  onToggle,
  labels,
  locale,
}: {
  summary: WorkTodoSummary;
  expanded: boolean;
  onToggle: () => void;
  labels?: ChatWorkRailLabels;
  locale?: string;
}) {
  const stepLabel = formatTodoSteps(summary, labels, locale);
  const title = resolveTodoTitle(labels, locale);
  return (
    <button
      type="button"
      className={cx("ef-chat__todo-summary", expanded && "ef-chat__todo-summary--expanded")}
      aria-expanded={expanded}
      aria-label={`${title}: ${stepLabel}`}
      onClick={onToggle}
    >
      <TodoProgressRing completed={summary.completed} total={summary.total} />
      <span>{stepLabel}</span>
    </button>
  );
}

export function WorkTodoCard({
  summary,
  active = false,
  showHeader = false,
  labels,
  locale,
}: {
  summary: WorkTodoSummary;
  active?: boolean;
  showHeader?: boolean;
  labels?: ChatWorkRailLabels;
  locale?: string;
}) {
  const title = resolveTodoTitle(labels, locale);
  const stepLabel = formatTodoSteps(summary, labels, locale);
  return (
    <section
      className={cx("ef-chat__todo-card", active && "ef-chat__todo-card--active")}
      aria-label={title}
      data-work-todos
      data-work-todos-active={active ? "true" : undefined}
    >
      {showHeader ? (
        <div className="ef-chat__todo-card-header">
          <TodoProgressRing
            completed={summary.completed}
            total={summary.total}
            active={active && summary.inProgress > 0}
          />
          <span className="ef-chat__todo-card-progress">{stepLabel}</span>
        </div>
      ) : null}
      <ol className="ef-chat__todo-list">
        {summary.items.map((item) => {
          const isRunning = item.status === "in_progress";
          return (
            <li
              key={item.id}
              className={cx(
                "ef-chat__todo-item",
                `ef-chat__todo-item--${item.status}`,
                isRunning && active && "ef-chat__todo-item--animated",
              )}
              data-todo-status={item.status}
            >
              <span className="ef-chat__todo-icon" aria-hidden="true">
                {item.status === "completed" ? (
                  <CheckCircle2 size={15} />
                ) : isRunning ? (
                  <LoaderCircle size={15} className={active ? "animate-spin" : undefined} />
                ) : item.status === "failed" ? (
                  <CircleX size={15} />
                ) : item.status === "cancelled" ? (
                  <CircleSlash size={15} />
                ) : (
                  <Circle size={15} />
                )}
              </span>
              <span className="ef-chat__todo-text">{item.content}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
