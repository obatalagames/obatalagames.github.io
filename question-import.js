const MAX_FILE_CHARACTERS = 1_000_000;
const MAX_IMPORT_QUESTIONS = 100;
const CHOICE_LETTERS = ["a", "b", "c", "d", "e", "f"];

function parseCsvRows(input) {
  const source = String(input ?? "").replace(/^\uFEFF/, "");
  if (source.length > MAX_FILE_CHARACTERS) throw new Error("Files must be 1 MB or smaller.");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let quoteClosed = false;

  function finishField() {
    row.push(field.trim());
    field = "";
    quoteClosed = false;
  }
  function finishRow() {
    finishField();
    if (row.some(value => value.length)) rows.push(row);
    row = [];
  }

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          quoteClosed = true;
        }
      } else field += character;
      continue;
    }
    if (quoteClosed && character !== "," && character !== "\r" && character !== "\n" && character !== " " && character !== "\t") {
      throw new Error("The CSV has text after a closing quote. Check the row's quotation marks.");
    }
    if (character === '"') {
      if (field.trim() || quoteClosed) throw new Error("A quote appears in an unquoted CSV field.");
      field = "";
      quoted = true;
    } else if (character === ",") finishField();
    else if (character === "\r" || character === "\n") {
      if (character === "\r" && source[index + 1] === "\n") index += 1;
      finishRow();
    } else if (!quoteClosed) field += character;
  }
  if (quoted) throw new Error("The CSV ends inside a quoted field.");
  if (field.length || row.length || quoteClosed) finishRow();
  return rows;
}

function canonicalHeader(value) {
  const header = String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (["question", "question_text", "prompt"].includes(header)) return "prompt";
  if (["answer", "correct_answer", "canonical_answer"].includes(header)) return "answer";
  const choice = header.match(/^(?:choice|option)_?([a-f])$/);
  if (choice) return `choice_${choice[1]}`;
  if (["accepted_answers", "also_accepted", "answer_aliases"].includes(header)) return "accepted_answers";
  if (["seconds", "seconds_per_attempt", "time_limit"].includes(header)) return "seconds";
  return header;
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function firstValue(object, keys) {
  for (const key of keys) if (hasOwn(object, key)) return object[key];
  return undefined;
}

function textValue(value) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function acceptedAnswerValues(value) {
  if (Array.isArray(value)) return value.map(textValue).filter(Boolean);
  if (typeof value === "string") return value.split(/[|\r\n]+/).map(item => item.trim()).filter(Boolean);
  return [];
}

function normalizeQuestion(record) {
  const prompt = textValue(firstValue(record, ["prompt", "question", "question_text"]));
  const answer = textValue(firstValue(record, ["answer", "correct_answer", "correctAnswer", "canonical_answer"]));
  const rawChoices = firstValue(record, ["choices", "options"]);
  const choices = Array.isArray(rawChoices) ? rawChoices.map(textValue).filter(Boolean) : [];
  const rawAccepted = firstValue(record, ["acceptedAnswers", "accepted_answers", "also_accepted", "answer_aliases"]);
  const acceptedAnswers = acceptedAnswerValues(rawAccepted);
  const secondsValue = firstValue(record, ["secondsPerAttempt", "seconds_per_attempt", "seconds", "time_limit"]);
  const secondsPerAttempt = secondsValue === undefined || secondsValue === "" ? 15 : Number(secondsValue);
  const errors = [];

  if (prompt.length < 8 || prompt.length > 500) errors.push("question must be 8–500 characters");
  if (answer.length < 1 || answer.length > 500) errors.push("answer must be 1–500 characters");
  if (rawChoices !== undefined && !Array.isArray(rawChoices)) errors.push("choices must be a list of answers");
  if (choices.length === 1 || choices.length > 6) errors.push("provide either no choices or 2–6 choices");
  if (Array.isArray(rawChoices) && rawChoices.some(choice => typeof choice !== "string" || !choice.trim())) {
    errors.push("each choice must be a non-empty text answer");
  }
  if (rawAccepted !== undefined && !Array.isArray(rawAccepted) && typeof rawAccepted !== "string") {
    errors.push("accepted answers must be a list of text answers");
  }
  if (Array.isArray(rawAccepted) && rawAccepted.some(item => typeof item !== "string" || !item.trim())) {
    errors.push("each accepted answer must be non-empty text");
  }
  if (choices.some(choice => choice.length > 160)) errors.push("each choice must be 160 characters or fewer");
  if (new Set(choices.map(choice => choice.toLowerCase())).size !== choices.length) errors.push("choices must be unique");
  if (choices.length >= 2 && !choices.some(choice => choice.toLowerCase() === answer.toLowerCase())) {
    errors.push("answer must match one of the choices");
  }
  if (acceptedAnswers.length > 20) errors.push("accepted answers can contain up to 20 variants");
  if (acceptedAnswers.some(item => item.length > 500)) errors.push("accepted answers must be 500 characters or fewer");
  if (!Number.isInteger(secondsPerAttempt) || secondsPerAttempt < 5 || secondsPerAttempt > 60) {
    errors.push("seconds must be a whole number from 5 to 60");
  }

  return {
    question: { prompt, answer, choices, acceptedAnswers, secondsPerAttempt },
    errors
  };
}

export function validateQuestionBatch(records, rowName = "Question", firstRowNumber = 1) {
  if (!Array.isArray(records) || records.length === 0) return { questions: [], errors: ["Add at least one question."] };
  if (records.length > MAX_IMPORT_QUESTIONS) throw new Error(`Import up to ${MAX_IMPORT_QUESTIONS} questions at a time.`);
  const questions = [];
  const errors = [];
  records.forEach((record, index) => {
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      errors.push(`${rowName} ${index + firstRowNumber}: must be an object with a question and answer.`);
      return;
    }
    const result = normalizeQuestion(record);
    if (result.errors.length) errors.push(`${rowName} ${index + firstRowNumber}: ${result.errors.join("; ")}.`);
    else questions.push(result.question);
  });
  return { questions, errors };
}

export function parseQuestionCsv(input) {
  const rows = parseCsvRows(input);
  if (rows.length < 2) throw new Error("Add a header row and at least one question to the CSV.");

  const headers = rows[0].map(canonicalHeader);
  if (new Set(headers).size !== headers.length) throw new Error("The CSV contains duplicate or conflicting column headers.");
  if (!headers.includes("prompt") || !headers.includes("answer")) {
    throw new Error("The CSV needs question and answer columns. Use the downloadable template for the exact format.");
  }
  if (rows.length - 1 > MAX_IMPORT_QUESTIONS) throw new Error(`Import up to ${MAX_IMPORT_QUESTIONS} questions at a time.`);

  const column = Object.fromEntries(headers.map((header, index) => [header, index]));
  const records = rows.slice(1).map(cells => {
    const value = header => column[header] === undefined ? "" : String(cells[column[header]] ?? "").trim();
    return {
      prompt: value("prompt"),
      answer: value("answer"),
      choices: CHOICE_LETTERS.map(letter => value(`choice_${letter}`)).filter(Boolean),
      acceptedAnswers: value("accepted_answers"),
      secondsPerAttempt: value("seconds") || 15
    };
  });
  return validateQuestionBatch(records, "Row", 2);
}

export function parseQuestionJson(input) {
  const source = String(input ?? "").replace(/^\uFEFF/, "");
  if (source.length > MAX_FILE_CHARACTERS) throw new Error("Files must be 1 MB or smaller.");
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch (_) {
    throw new Error("The JSON file could not be read. Check for missing commas, quotes, or brackets.");
  }
  const records = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" ? parsed.questions : null;
  if (!Array.isArray(records)) throw new Error("JSON must contain a list of questions, either as an array or inside a 'questions' field.");
  if (records.length === 0) throw new Error("Add at least one question to the JSON file.");
  return validateQuestionBatch(records);
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function questionCsvTemplate() {
  return [
    ["question", "answer", "choice_a", "choice_b", "choice_c", "choice_d", "accepted_answers", "seconds"],
    ["Which city is the capital of France?", "Paris", "Paris", "Rome", "Madrid", "Lisbon", "", "20"],
    ["What chemical formula represents water?", "H2O", "", "", "", "", "water|dihydrogen monoxide", "15"]
  ].map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function questionJsonTemplate() {
  return `${JSON.stringify({
    questions: [
      {
        question: "Which city is the capital of France?",
        answer: "Paris",
        choices: ["Paris", "Rome", "Madrid", "Lisbon"],
        secondsPerAttempt: 20
      },
      {
        question: "What chemical formula represents water?",
        answer: "H2O",
        acceptedAnswers: ["water", "dihydrogen monoxide"],
        secondsPerAttempt: 15
      }
    ]
  }, null, 2)}\n`;
}
