import type { Ask } from './agents.ts';
import { parseJson } from './agents.ts';

export type Answer = { search: string; replace: string; witness: string };
export type Check = { ok: true; patch: string } | { ok: false; problem: string; output: string };

export async function plantBug(o: {
  fileContent: string;
  genuine: string;
  existingTest: string;
  ask: Ask;
  check: (answer: Answer) => Promise<Check>;
  rounds?: number;
}): Promise<{ patch: string; witness: string } | null> {
  const maxRounds = o.rounds ?? 4;
  
  const firstPrompt = buildFirstPrompt(o.fileContent, o.genuine, o.existingTest);
  
  let prompt = firstPrompt;
  
  for (let round = 0; round < maxRounds; round++) {
    const answerText = await o.ask(prompt);
    let answer: Answer;
    
    try {
      answer = parseJson<Answer>(answerText);
    } catch {
      prompt = buildRetryPrompt(firstPrompt, answerText, 'the answer was not the JSON asked for', '');
      continue;
    }
    
    if (typeof answer.search !== 'string' || typeof answer.replace !== 'string' || typeof answer.witness !== 'string') {
      prompt = buildRetryPrompt(firstPrompt, answerText, 'the answer was not the JSON asked for', '');
      continue;
    }
    
    if (answer.search === answer.replace) {
      prompt = buildRetryPrompt(firstPrompt, answerText, 'search and replace are equal', '');
      continue;
    }
    
    const occurrences = countOccurrences(o.fileContent, answer.search);
    if (occurrences !== 1) {
      prompt = buildRetryPrompt(firstPrompt, answerText, 'search does not occur exactly once in the file', '');
      continue;
    }
    
    const checkResult = await o.check(answer);
    
    if (checkResult.ok) {
      return { patch: checkResult.patch, witness: answer.witness };
    }
    
    const outputTail = checkResult.output.slice(-1500);
    prompt = buildRetryPrompt(firstPrompt, answerText, checkResult.problem, outputTail);
  }
  
  return null;
}

function buildFirstPrompt(fileContent: string, genuine: string, existingTest: string): string {
  let prompt = `File after genuine fix:\n${fileContent}\n\nGenuine patch:\n${genuine}`;
  
  if (existingTest.length > 0) {
    const first60Lines = existingTest.split('\n').slice(0, 60).join('\n');
    prompt += `\n\nExisting test file, for its imports and helpers:\n${first60Lines}`;
  }
  
  prompt += `\n\nImport every function you use. Use the same import style as the existing test file. Keep search and replace as short as possible.`;
  
  return prompt;
}

function buildRetryPrompt(
  firstPrompt: string,
  previousAnswer: string,
  problem: string,
  outputTail: string
): string {
  return `${firstPrompt}\n\nYour previous answer:\n${previousAnswer}\nProblem:\n${problem}\n${outputTail}\nCorrect it and answer with the full JSON again.`;
}

function countOccurrences(haystack: string, needle: string): number {
  if (needle.length === 0) return 0;
  let count = 0;
  let index = 0;
  while ((index = haystack.indexOf(needle, index)) !== -1) {
    count++;
    index += needle.length;
  }
  return count;
}
