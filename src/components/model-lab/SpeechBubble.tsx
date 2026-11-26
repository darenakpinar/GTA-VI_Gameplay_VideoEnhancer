import type { AgentSpec } from "./types";

export function agentMessage(agent: AgentSpec, previous?: string) {
  const messages = agent.destination
    ? ["Routing jobs!", "Next delivery!", "Moving a batch."]
    : agent.state === "carrying"
      ? ["Dataset delivery!", "Carrying a batch.", ...agent.zone.jobs]
      : ["Working!", ...agent.zone.jobs];
  const options = messages.filter((message) => message !== previous);
  return options[Math.floor(Math.random() * options.length)];
}
export function SpeechBubble({ id, text }: { id: string; text: string }) {
  return (
    <span className="ml-speech">
      <small>{id}</small>
      {text}
    </span>
  );
}
