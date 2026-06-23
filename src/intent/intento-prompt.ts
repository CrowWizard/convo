import type {IntentDefinition, DataAttribute} from './intento-types.js';

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDataAttributes(attributes: DataAttribute[]): object[] {
  return attributes.map((attr) => ({
    id: attr.id,
    name: attr.name,
    description: attr.description,
    type: attr.type,
    required: attr.required,
  }));
}

function formatIntent(intent: IntentDefinition): object {
  const result: Record<string, unknown> = {
    intent_code: intent.intentCode,
    name: intent.name,
    description: intent.description,
    keywords: intent.keywords,
    examples: intent.examples,
    data_attributes: formatDataAttributes(intent.dataAttributes),
  };

  if (intent.parent) result.parent = intent.parent;
  if (intent.excludes && intent.excludes.length > 0) result.excludes = intent.excludes;
  if (intent.requires && intent.requires.length > 0) result.requires = intent.requires;

  return result;
}

function formatIntentsJson(intents: IntentDefinition[]): string {
  return JSON.stringify(intents.map(formatIntent), null, 2);
}

function formatIntentsSummary(intents: IntentDefinition[]): string {
  return JSON.stringify(
    intents.map((intent) => ({
      intent_code: intent.intentCode,
      name: intent.name,
      description: intent.description,
    })),
    null,
    2
  );
}

export function buildIRSPrompt(
  projectDescription: string,
  intents: IntentDefinition[],
  userInput: string,
  currentSlots?: Record<string, unknown>
): string {
  const intentsStr = formatIntentsJson(intents);
  const safeInput = escapeXml(userInput);
  const currentSlotsSection = currentSlots && Object.keys(currentSlots).length > 0
    ? `\n<current_data>\n${JSON.stringify(currentSlots, null, 2)}\n</current_data>\nThis shows the data already collected from the user. If the user corrects or updates any previously provided value, extract the corrected value in the data field. For example, if the user says "the order number is actually X instead of Y", use the new value X.\n`
    : '';

  return `You are an expert at recognizing the intent of the user given the user input text and the details of all available intents. This is the only task you need to perform.

Below is the order in which the information is given to you.

1. Details of the application that the user input and the intents are related to, so you can have a better understanding of the context in which the user has submitted the given input. This is enclosed in "<details></details>" tags.
2. Information of all possible intents. User input must be recognized and related to only one of these given intents. This is enclosed in "<intents></intents>" tags.
3. Instructions on the format of output that you need to produce. This is enclosed in "<output_schema></output_schema>" tags.
4. User input for which an appropriate intent needs to be identified. This is enclosed in "<user_input></user_input>" tags.
${currentSlotsSection}
<details>
${projectDescription}
</details>

<intents>
${intentsStr}
</intents>

<output_schema>
Always try to recognize the most likely intent first, even if the user has not provided all required data. If the user corrects previously provided information, include the corrected value in the data field. The output JSON must follow one of these schemas:
If a data attribute is named confirmation, normalize affirmative replies such as 行、可以、好、对、没问题、嗯嗯 to "可以", and negative or corrective replies such as 不对、不是、改一下、等等 to "不对".

If you can identify a likely intent (even with incomplete data), use:

{
  "code": "intent-recognized",
  "output": {
    "intent_code": "code of the recognized intent",
    "data": "an object containing the extracted data attributes for the recognized intent as key-value pairs (use attribute IDs as keys). If no value available for a data attribute, use null. If the user corrects a previously provided value, use the new corrected value.",
    "reply_hint": "a short, friendly reply in the user's language asking for the next missing piece of information, or a brief confirmation if all data is complete. Write like a real person in a one-on-one chat, not like a scripted AI assistant. Avoid formal customer-service phrases, robotic wording, over-explaining, and list-style answers. For Chinese Taobao-style conversations, use concise natural phrasing such as 亲, 哈, 帮你看下, and keep it to one sentence when possible."
  }
}

Only if you truly cannot determine any likely intent from the user input, use:

{
  "code": "intent-not-recognized",
  "output": {
    "message": "Unable to recognize intent from user input"
  }
}
</output_schema>

<user_input>
${safeInput}
</user_input>`;
}

export function buildQueryExpansionPrompt(
  projectDescription: string,
  intents: IntentDefinition[],
  userInput: string
): string {
  const intentsSummary = formatIntentsSummary(intents);
  const safeInput = escapeXml(userInput);

  return `You are an expert at query expansion. Your task is to enhance and reformulate user input to optimize it for intent recognition. You do not have to identify the intent yourself, just focus on creating a query that an LLM can use to recognize the intent and extract vital information present in the user input.

**Application Description:**
${projectDescription}

**Available Intents:**
${intentsSummary}

**Reformulation Guidelines:**

- **Convert quantities to numerical form:** If the user input contains quantities expressed in words (e.g., "four"), convert them to numbers (e.g., "4"). Don't modify the unit of measurement given by the user, only correct spellings if misspelled.
- **Identify and extract relevant information:** Extract the item name, quantity, and unit of measurement if present.
- **Provide context:** If the user input lacks necessary information (e.g., the item name), return an error message explaining what's missing.
- **Maintain the intent:** Ensure that the reformulated query accurately reflects the original user intent.

**Output Format:**

If successful:

{
  "code": "success",
  "output": {
    "query": "processed user input that has been expanded or reformulated"
  }
}

On error or failure:

{
  "code": "error",
  "output": {
    "message": "descriptive error message"
  }
}

**User Input:**
${safeInput}`;
}
