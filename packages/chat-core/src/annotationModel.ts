/**
 * Platform-neutral annotation helpers.
 *
 * Kept apart from `annotations.ts` so both the browser bundles and the
 * `./headless` entry (React Native, Node) can resolve annotations without
 * pulling in DOM selection and editor helpers.
 */
import type { ChatMessage } from "./types";
import {
  defaultChatAnnotationLabels,
  type ChatAnnotation,
  type ChatAnnotationLabels,
} from "./annotationTypes";

/**
 * Resolve citations only inside the originating user turn, including streamed
 * replies. The footer that lists uncited annotations is restricted separately
 * by {@link chatAnnotationAnswerMessageIds} to the turn's final answer.
 */
export function chatAnnotationsByMessage(messages: readonly ChatMessage[]): Map<string, ChatAnnotation[]> {
  const result = new Map<string, ChatAnnotation[]>();
  let annotations: ChatAnnotation[] = [];
  for (const message of messages) {
    if (message.role === "USER" && !message.interactionResponse) annotations = message.annotations ?? [];
    result.set(message.messageId, annotations);
  }
  return result;
}

/**
 * Message ids allowed to list uncited annotations.
 *
 * Only the final answer of a turn shows the user comments that were not cited
 * inline, at the end of that answer. Intermediate assistant messages (process
 * narratives and earlier replies) must not repeat them. `finalAnswerIds` are
 * the final answers resolved by the transcript work timeline; plain message
 * lists without timeline records fall back to their last assistant message.
 */
export function chatAnnotationAnswerMessageIds(
  messages: readonly ChatMessage[],
  finalAnswerIds: ReadonlySet<string> = new Set(),
): Set<string> {
  const result = new Set<string>();
  let turnOpen = false;
  let turnHasFinal = false;
  let lastAssistant: string | undefined;
  const finishTurn = () => {
    if (!turnOpen) return;
    if (!turnHasFinal && lastAssistant !== undefined) result.add(lastAssistant);
    turnHasFinal = false;
    lastAssistant = undefined;
  };
  for (const message of messages) {
    if (message.role === "USER" && !message.interactionResponse) {
      // A resolved final answer owns the references; otherwise fall back to
      // the turn's last assistant message.
      finishTurn();
      turnOpen = true;
      continue;
    }
    if (!turnOpen || message.role !== "ASSISTANT") continue;
    if (finalAnswerIds.has(message.messageId)) {
      result.add(message.messageId);
      turnHasFinal = true;
      lastAssistant = undefined;
    } else if (!turnHasFinal) {
      lastAssistant = message.messageId;
    }
  }
  finishTurn();
  return result;
}

export function chatAnnotationTooltip(annotation: ChatAnnotation, labels: ChatAnnotationLabels = defaultChatAnnotationLabels): string {
  return `${labels.selectedText}:\n${annotation.selectedText}\n\n${labels.userComment}:\n${annotation.comment}`;
}

export function chatAnnotationForHref(href: string | undefined, annotations: readonly ChatAnnotation[]): ChatAnnotation | undefined {
  return annotations.find(item => href === `#chat-annotation-${item.id}`);
}
