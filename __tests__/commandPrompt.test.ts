// The prompt on the phone must be BYTE-IDENTICAL to the prompt the model was trained with.
// test-fixtures/goldenPrompts.ts was written by prompt_format.py (the training code) with made-up names.
import { chatText } from '../src/agent/commandPrompt';
import { commandText, parseCommands } from '../src/agent/commands';
import { COMMAND_GRAMMAR } from '../src/agent/commandGrammar';

import { GOLDEN_PROMPTS as golden } from '../test-fixtures/goldenPrompts';

describe('prompt parity with training (prompt_format.py)', () => {
  test(`all ${golden.length} golden prompts match byte for byte`, () => {
    const bad = golden.filter((g) => chatText(g.state, g.heard) !== g.prompt);
    expect(bad).toEqual([]);
  });
});

describe('command format (schema.py)', () => {
  test('reads several commands in order', () => {
    expect(parseCommands('cancel\ncall who="Salman Khalid"')).toEqual([
      { verb: 'cancel', args: {} },
      { verb: 'call', args: { who: 'Salman Khalid' } },
    ]);
    expect(parseCommands('alarm time="7:30" date="the day after tomorrow"')).toEqual([
      { verb: 'alarm', args: { time: '7:30', date: 'the day after tomorrow' } },
    ]);
  });

  test('refuses anything outside the format', () => {
    expect(parseCommands('')).toBeNull();
    expect(parseCommands('call who=""')).toBeNull(); // empty value
    expect(parseCommands('fly to="moon"')).toBeNull(); // unknown command
    expect(parseCommands('call place="Lahore"')).toBeNull(); // detail not allowed for call
    expect(parseCommands('call who="A" who="B"')).toBeNull(); // repeated detail
    expect(parseCommands('yes\nyes\nyes\nyes\nyes')).toBeNull(); // more than 4
    expect(parseCommands('{"intent": "call_contact"}')).toBeNull(); // the old JSON format
  });

  test('writes the task line like training (details in schema order)', () => {
    expect(commandText({ verb: 'message', args: { text: 'I am late', who: 'Bilal' } })).toBe('message who="Bilal" text="I am late"');
    expect(commandText({ verb: 'call', args: {} })).toBe('call');
  });

  test('the grammar is the generated v3.1 grammar (letter-only rule names)', () => {
    expect(COMMAND_GRAMMAR.startsWith('root ::= command')).toBe(true);
    const names = [...COMMAND_GRAMMAR.matchAll(/^([^\s]+) ::=/gm)].map((m) => m[1]);
    expect(names.every((n) => /^[a-z]+$/i.test(n))).toBe(true);
  });
});
