/* About: a short explanation of what Kiro Overdrive is for. */
import { el, icon } from './ui.js';

const BLOCKS = [
  { cls: 'violet', icon: 'safety', title: 'Asks before it breaks things', body: 'Kiro checks with you before it deletes, truncates or touches production, and Guardian blocks secrets from reaching files, tickets or commits.' },
  { cls: 'peach', icon: 'plan', title: 'Remembers your project', body: 'Your stack, conventions and decisions are kept in the repo, so a new chat doesn’t start from zero. New files get a header saying what they’re for.' },
  { cls: 'mint', icon: 'comms', title: 'Writes the status updates', body: 'Type #standup, #meeting-notes or #handoff and get a draft you can paste into Teams or Jira.' },
];

export function mountAbout(root, ctx) {
  root.replaceChildren(
    el('div', { className: 'about-intro' }, [
      el('h1', { className: 'about-title up', textContent: 'What is Kiro Overdrive?' }),
      el('p', { className: 'about-lead up d1', textContent: 'Kiro Overdrive is a set of steering files, commands and hooks for Kiro that we use on our own data projects. You install it with one terminal command, and it won’t touch files you already have.' })
    ]),
    el('div', { className: 'about-grid' }, BLOCKS.map((b, i) => el('div', { className: `about-card tile up ${b.cls}`, style: `animation-delay:${160 + i * 80}ms` }, [
      el('span', { className: 'about-icon' }, [icon(b.icon, 26)]),
      el('h2', { className: 'about-card-title', textContent: b.title }),
      el('p', { textContent: b.body })
    ]))),
    el('button', { type: 'button', className: 'btn dark xl up', style: 'animation-delay:420ms', onClick: () => ctx.navigate('start') }, ['Get started', icon('arrow', 18)])
  );
}
