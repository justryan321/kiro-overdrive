/* About: a short explanation of what Kiro Overdrive is for. */
import { el, icon } from './ui.js';

const BLOCKS = [
  { cls: 'violet', icon: 'safety', title: 'Safe from the start', body: 'Kiro asks before anything destructive or anything touching production, and secrets are blocked before they reach files, tickets or commits.' },
  { cls: 'peach', icon: 'plan', title: 'Organised from day one', body: 'New files get a clear header, SQL is checked as it’s saved, stale docs are flagged, and Kiro remembers your project’s decisions between chats.' },
  { cls: 'mint', icon: 'comms', title: 'Faster everyday work', body: 'Standups, meeting notes, ticket specs and handoffs each take one command.' },
];

export function mountAbout(root, ctx) {
  root.replaceChildren(
    el('div', { className: 'about-intro' }, [
      el('h1', { className: 'about-title up', textContent: 'What is Kiro Overdrive?' }),
      el('p', { className: 'about-lead up d1', textContent: 'Kiro Overdrive gets your project ready for development in Kiro in a couple of minutes. Instead of writing your own rules, commands and checks from scratch, you install a tested set with one command and start building straight away.' })
    ]),
    el('div', { className: 'about-grid' }, BLOCKS.map((b, i) => el('div', { className: `about-card tile up ${b.cls}`, style: `animation-delay:${160 + i * 80}ms` }, [
      el('span', { className: 'about-icon' }, [icon(b.icon, 26)]),
      el('h2', { className: 'about-card-title', textContent: b.title }),
      el('p', { textContent: b.body })
    ]))),
    el('button', { type: 'button', className: 'btn dark xl up', style: 'animation-delay:420ms', onClick: () => ctx.navigate('start') }, ['Get started', icon('arrow', 18)])
  );
}
