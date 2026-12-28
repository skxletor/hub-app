#!/usr/bin/env node
// Stands in for Claude Code: checks how it was called and gives back timer lengths.
let text = ''; process.stdin.on('data', (d) => { text += d; }).on('end', () => {
    if (process.env.ANTHROPIC_API_KEY) return console.log(JSON.stringify({ type: 'result', is_error: true, result: 'an API key got through' }));
    if (text.includes('About them:')) {
        const about = JSON.parse(text.split('About them:\n')[1]); require('fs').appendFileSync(process.env.HUB_WINDOWS_FILE + '.think', text + '\n====\n');
        return setTimeout(() => console.log(JSON.stringify({ type: 'result', is_error: false, result: 'Sure:\n' + JSON.stringify({ kinds: about.todo.map((t) => ({ n: t.n, kind: /intern|badge|drawing/.test(t.line) ? 'important' : /clean desk|sticker|running/.test(t.line) ? 'note' : 'task' })), ideas: [{ text: 'Make a one page thermo formula sheet', why: 'Thermo exam 1 is in 2 days', minutes: 30 }, { text: 'Pack your bag for Dynamics', why: 'Dynamics is later today', minutes: 7 }] }) })), 500);
    }
    if (text.includes('The task:')) { require('fs').appendFileSync(process.env.HUB_WINDOWS_FILE + '.think', text); return setTimeout(() => console.log(JSON.stringify({ type: 'result', is_error: false, result: JSON.stringify({ summary: 'You can solve a problem from each exam topic without your notes, by the exam in 2 days.', steps: [{ text: 'List the exam topics from your syllabus', minutes: 10 }, { text: 'Rework two homework problems per topic', minutes: 45 }, { text: 'Do a practice exam with a timer', minutes: 40 }], prompts: [{ label: 'Learn from slides', text: '/learning-slides I have Thermo exam 1 in 2 days. Teach me the attached lecture slides and focus on the parts exams usually ask about. (Attach your slides first.)' }] }) })), 500); }
    const tasks = JSON.parse(text.split('\nTasks:\n')[1].split('\n\nAnswer')[0]), says = [[20, 'Open the first application'], [45, 'Set up a test piece'], [15, 'Grab a trash bag'], [30, 'Sketch it on paper']];
    setTimeout(() => console.log(JSON.stringify({ type: 'result', is_error: false, result: '```json\n' + JSON.stringify({ tasks: tasks.map((t, i) => ({ n: t.n, minutes: says[i % 4][0], step: says[i % 4][1] })) }) + '\n```' })), 300);
});
