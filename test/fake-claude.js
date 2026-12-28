#!/usr/bin/env node
// Stands in for Claude Code: checks how it was called and gives back timer lengths.
let text = ''; process.stdin.on('data', (d) => { text += d; }).on('end', () => {
    if (process.env.ANTHROPIC_API_KEY) return console.log(JSON.stringify({ type: 'result', is_error: true, result: 'an API key got through' }));
    const tasks = JSON.parse(text.split('\nTasks:\n')[1].split('\n\nAnswer')[0]), says = [[20, 'Open the first application'], [45, 'Set up a test piece'], [15, 'Grab a trash bag'], [30, 'Sketch it on paper']];
    setTimeout(() => console.log(JSON.stringify({ type: 'result', is_error: false, result: '```json\n' + JSON.stringify({ tasks: tasks.map((t, i) => ({ n: t.n, minutes: says[i % 4][0], step: says[i % 4][1] })) }) + '\n```' })), 300);
});
