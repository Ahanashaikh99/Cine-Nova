// Discussion threads and "watch together" plans on movie and TV pages.
// Everything here talks to /api/community. Text from people is always escaped before it is shown.
import { escape as e } from './ui.mjs';

const MODE_LABEL = { online: 'Online', offline: 'In person' };

function formatWhen(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date to be confirmed' : date.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function postHtml(post, { reply, signedIn }) {
  const actions = [
    !reply && signedIn ? `<button type="button" class="text-link" data-community="reply" data-post="${e(post.id)}">Reply</button>` : '',
    signedIn ? `<button type="button" class="text-link" data-community="report" data-post="${e(post.id)}">Report</button>` : '',
    post.mine ? `<button type="button" class="text-link danger" data-community="delete" data-post="${e(post.id)}">Delete</button>` : '',
  ].join('');
  return `<article class="thread-post${reply ? ' reply' : ''}"><header><strong>${e(post.authorName)}</strong><time>${e(String(post.createdAt || '').slice(0, 10))}</time></header><p>${e(post.body)}</p><div class="thread-actions">${actions}</div></article>`;
}

function discussionHtml(posts, { signedIn }) {
  const top = posts.filter(post => !post.parentId);
  const threads = top.map(post => {
    const replies = posts.filter(reply => reply.parentId === post.id);
    return `<div class="thread">${postHtml(post, { reply: false, signedIn })}${replies.map(reply => postHtml(reply, { reply: true, signedIn })).join('')}</div>`;
  }).join('');
  const composer = signedIn
    ? `<form class="community-form" id="post-form"><label><span class="visually-hidden">Your message</span><textarea name="body" maxlength="1000" required placeholder="Share a thought about this title…"></textarea></label><button class="button primary" type="submit">Post</button></form>`
    : `<p class="muted">Sign in to join the conversation.</p>`;
  return `<div class="community-panel"><h3>Discussion</h3>${composer}${threads || '<p class="muted">No messages yet. Start the conversation.</p>'}</div>`;
}

function planActions(plan, signedIn) {
  if (!signedIn || plan.past) return '';
  if (plan.isHost) return `<button type="button" class="button secondary" data-community="cancel-plan" data-plan="${e(plan.id)}">Cancel plan</button>`;
  if (plan.joined) return `<button type="button" class="button secondary" data-community="leave-plan" data-plan="${e(plan.id)}">Leave</button>`;
  if (plan.spotsLeft > 0) return `<button type="button" class="button primary" data-community="join-plan" data-plan="${e(plan.id)}">I'm in</button>`;
  return '<span class="muted">Full</span>';
}

function planHtml(plans, { signedIn }) {
  const cards = plans.map(plan => `<article class="plan-card${plan.past ? ' past' : ''}">
      <header><strong>${e(formatWhen(plan.when))}</strong><span class="plan-mode">${e(MODE_LABEL[plan.mode] || plan.mode)}</span></header>
      <p class="plan-place">${e(plan.place)}</p>
      <p class="muted">Hosted by ${e(plan.host)} · ${plan.going} of ${plan.maxPeople} going${plan.spotsLeft === 0 && !plan.past ? ' · full' : ''}${plan.past ? ' · already started' : ''}</p>
      ${plan.attendees.length ? `<p class="plan-people">${plan.attendees.map(name => e(name)).join(', ')}</p>` : ''}
      ${plan.note ? `<p>${e(plan.note)}</p>` : ''}
      <div class="plan-actions">${planActions(plan, signedIn)}</div>
    </article>`).join('');
  const form = signedIn
    ? `<form class="community-form plan-form" id="plan-form">
        <label>When<input type="datetime-local" name="when" required></label>
        <label>How<select name="mode"><option value="offline">In person</option><option value="online">Online</option></select></label>
        <label>Place<input type="text" name="place" maxlength="200" placeholder="Cinema, address or home (in person only)"></label>
        <label>People (including you)<input type="number" name="maxPeople" min="2" max="50" value="4" required></label>
        <label class="wide">Note<textarea name="note" maxlength="500" placeholder="Popcorn on me, bring snacks…"></textarea></label>
        <button class="button primary" type="submit">Make a plan</button>
      </form>`
    : `<p class="muted">Sign in to plan a watch together.</p>`;
  return `<div class="community-panel"><h3>Watch together</h3>${form}${cards || '<p class="muted">No plans yet. Suggest a time and see who is in.</p>'}</div>`;
}

/**
 * Creates the discussion and watch-together section for one title.
 * @param {object} deps - { api, notify, friendlyError, getContext } from app.mjs. getContext() returns { type, id, version } or null.
 */
export function createCommunity({ api, notify, friendlyError, getContext, reload }) {
  const pathFor = (type, id, rest) => `/community/${type}/${id}${rest}`;

  return {
    /** HTML shell that load() fills in. */
    shell: () => `<section class="community" id="community" aria-labelledby="community-heading"><h2 id="community-heading">Talk about it. Plan it together.</h2><div class="community-grid"><div id="discussion"><p class="muted">Loading the discussion…</p></div><div id="plans"><p class="muted">Loading plans…</p></div></div></section>`,

    async load(type, id) {
      const signedIn = Boolean(api.getSession());
      const options = { auth: signedIn };
      const [posts, plans] = await Promise.allSettled([
        api.request(pathFor(type, id, '/posts'), options),
        api.request(pathFor(type, id, '/plans'), options),
      ]);
      const discussion = document.querySelector('#discussion');
      const planList = document.querySelector('#plans');
      if (!discussion || !planList) return;
      discussion.innerHTML = posts.status === 'fulfilled'
        ? discussionHtml(posts.value.posts, { signedIn })
        : `<p class="notice error" role="alert">${e(friendlyError(posts.reason))}</p>`;
      planList.innerHTML = plans.status === 'fulfilled'
        ? planHtml(plans.value.plans, { signedIn })
        : `<p class="notice error" role="alert">${e(friendlyError(plans.reason))}</p>`;
    },

    /** Handles buttons inside the section. Returns true when the click was handled. */
    async click(event) {
      const button = event.target.closest('[data-community]');
      if (!button) return false;
      const context = getContext();
      if (!context) return true;
      const { type, id } = context;
      const action = button.dataset.community;
      event.preventDefault();
      button.disabled = true;
      try {
        if (action === 'reply') {
          const article = button.closest('.thread-post');
          if (article.nextElementSibling?.classList.contains('reply-form')) article.nextElementSibling.remove();
          else article.insertAdjacentHTML('afterend', `<form class="community-form reply-form" data-parent="${e(button.dataset.post)}"><label><span class="visually-hidden">Your reply</span><textarea name="body" maxlength="1000" required placeholder="Write a reply…"></textarea></label><button class="button primary" type="submit">Reply</button></form>`);
          return true;
        }
        if (action === 'report') {
          await api.request(`/community/posts/${button.dataset.post}/report`, { auth: true, method: 'POST' });
          notify('Thanks. We will take a look.');
        } else if (action === 'delete') {
          if (!window.confirm('Delete this post and its replies?')) return true;
          await api.request(`/community/posts/${button.dataset.post}`, { auth: true, method: 'DELETE' });
          notify('Post deleted.');
        } else if (action === 'join-plan') {
          await api.request(`/community/plans/${button.dataset.plan}/join`, { auth: true, method: 'POST' });
          notify("You're in.");
        } else if (action === 'leave-plan') {
          await api.request(`/community/plans/${button.dataset.plan}/leave`, { auth: true, method: 'POST' });
          notify('You left the plan.');
        } else if (action === 'cancel-plan') {
          if (!window.confirm('Cancel this plan for everyone?')) return true;
          await api.request(`/community/plans/${button.dataset.plan}`, { auth: true, method: 'DELETE' });
          notify('Plan cancelled.');
        }
        await reload(type, id);
      } catch (error) {
        if (error.name !== 'AbortError') notify(friendlyError(error));
      } finally { button.disabled = false; }
      return true;
    },

    /** Handles the post, reply and plan forms. Returns true when the submit was handled. */
    async submit(event) {
      const form = event.target;
      const isPost = form.id === 'post-form';
      const isReply = form.classList.contains('reply-form');
      const isPlan = form.id === 'plan-form';
      if (!isPost && !isReply && !isPlan) return false;
      event.preventDefault();
      const context = getContext();
      if (!context) return true;
      const { type, id } = context;
      const values = Object.fromEntries(new FormData(form));
      const submit = form.querySelector('[type=submit]');
      submit.disabled = true;
      try {
        if (isPlan) {
          const when = new Date(values.when);
          if (Number.isNaN(when.getTime())) throw new Error('Pick a date and time.');
          const body = { when: when.toISOString(), mode: values.mode, place: values.place.trim(), maxPeople: Number(values.maxPeople), note: values.note.trim() };
          await api.request(pathFor(type, id, '/plans'), { auth: true, method: 'POST', body });
          notify('Plan created. Share the link so others can join.');
        } else {
          const body = { body: values.body.trim(), ...(isReply ? { parentId: form.dataset.parent } : {}) };
          await api.request(pathFor(type, id, '/posts'), { auth: true, method: 'POST', body });
          notify(isReply ? 'Reply posted.' : 'Posted.');
        }
        form.reset();
        await reload(type, id);
      } catch (error) {
        notify(friendlyError(error));
      } finally { submit.disabled = false; }
      return true;
    },
  };
}
