const SAFE_NO_QUESTION_REPLY = "这个先不继续追问，您可以按方便的节奏补充。";

export function applyReplyBounds(reply: string, maxSentences: number, maxQuestions: number): string {
  const firstQuestionIndex = reply.search(/[？?]/);
  const source = maxQuestions === 0 && firstQuestionIndex >= 0
    ? reply.slice(0, firstQuestionIndex + 1)
    : reply;
  const units = source.match(/[^。！？!?]+[。！？!?][”’"')）】]*|[^。！？!?]+$/g)
    ?.map((unit) => unit.trim()).filter(Boolean) ?? [];
  const bounded: string[] = [];
  let questions = 0;

  for (const unit of units) {
    const isQuestion = /[？?][”’"')）】]*$/.test(unit);
    if (isQuestion && questions >= maxQuestions) {
      const statement = statementBeforeQuestion(unit);
      if (statement !== undefined) bounded.push(statement);
      break;
    }
    if (isQuestion) questions += 1;
    bounded.push(unit);
    if (bounded.length >= maxSentences) break;
  }

  return bounded.slice(0, maxSentences).join("") || SAFE_NO_QUESTION_REPLY;
}

function statementBeforeQuestion(unit: string): string | undefined {
  const body = unit.replace(/[？?][”’"')）】]*$/, "");
  const separator = Math.max(body.lastIndexOf("，"), body.lastIndexOf(","), body.lastIndexOf("；"), body.lastIndexOf(";"));
  if (separator < 3) return undefined;
  const prefix = body.slice(0, separator).trim();
  if (/[吗么呢哪谁什么多少几为何怎么是否]$/.test(prefix)) return undefined;
  return `${prefix}。`;
}
