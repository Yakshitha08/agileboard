import { useCallback, useEffect, useState } from 'react'
import { api } from './api.js'

const STATUSES = { todo: 'To do', in_progress: 'In progress', done: 'Done' }
const PRIORITIES = { 1: 'High', 2: 'Medium', 3: 'Low' }
const form = e => Object.fromEntries(new FormData(e.target))

export default function App() {
  const [user, setUser] = useState(sessionStorage.getItem('user'))
  return user ? <Workspace user={user} /> : <Login onLogin={setUser} />
}

function Login({ onLogin }) {
  const [isNew, setIsNew] = useState(false)
  const [error, setError] = useState('')

  async function submit(e) {
    e.preventDefault()
    try {
      const res = await api(isNew ? '/auth/register' : '/auth/login', 'POST', form(e))
      sessionStorage.setItem('token', res.token)
      sessionStorage.setItem('user', res.username)
      onLogin(res.username)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <form className="card login" onSubmit={submit}>
      <h1>AgileBoard</h1>
      <input name="username" placeholder="Username" required />
      <input name="password" type="password" placeholder="Password (min 8)" required />
      {isNew && <input name="team_code" type="password" placeholder="Team code" required />}
      {error && <p className="error">{error}</p>}
      <button>{isNew ? 'Create account' : 'Log in'}</button>
      <button type="button" className="link" onClick={() => { setIsNew(!isNew); setError('') }}>
        {isNew ? 'I already have an account' : 'New here? Register'}
      </button>
    </form>
  )
}

function Workspace({ user }) {
  const [projects, setProjects] = useState([])
  const [users, setUsers] = useState([])
  const [project, setProject] = useState(null)
  const [error, setError] = useState('')

  const open = useCallback(async id => setProject(await api(`/projects/${id}`)), [])

  // Run a change, then reload so the screen matches the database.
  async function run(action, reloadId = project?.id) {
    try {
      setError('')
      await action()
      setProjects(await api('/projects'))
      if (reloadId) await open(reloadId)
    } catch (err) {
      setError(err.message)
    }
  }

  useEffect(() => {
    Promise.all([api('/projects'), api('/users')])
      .then(([p, u]) => { setProjects(p); setUsers(u) })
      .catch(err => setError(err.message))
  }, [])

  async function logout() {
    await api('/auth/logout', 'POST').catch(() => {})
    sessionStorage.clear()
    location.reload()
  }

  function addProject(e) {
    e.preventDefault()
    const el = e.target
    run(async () => {
      const created = await api('/projects', 'POST', form(e))
      el.reset()
      await open(created.id)
    }, null)
  }

  return (
    <div className="layout">
      <aside>
        <h2>AgileBoard</h2>
        {projects.map(p => (
          <button key={p.id} className={p.id === project?.id ? 'item active' : 'item'}
                  onClick={() => run(async () => {}, p.id)}>{p.name}</button>
        ))}
        <form onSubmit={addProject}>
          <input name="name" placeholder="New project" required />
          <button>Add project</button>
        </form>
        <p>{user} <button className="link" onClick={logout}>Log out</button></p>
      </aside>
      <main>
        {error && <p className="error">{error}</p>}
        {project
          ? <Board key={project.id} project={project} users={users} run={run}
                   onDeleted={() => setProject(null)} />
          : <p>Select or create a project.</p>}
      </main>
    </div>
  )
}

function Board({ project, users, run, onDeleted }) {
  const [filter, setFilter] = useState('')

  function addStory(e) {
    e.preventDefault()
    const el = e.target
    const data = form(e)
    run(async () => {
      await api(`/projects/${project.id}/stories`, 'POST',
                { ...data, priority: Number(data.priority) })
      el.reset()
    })
  }

  function rename() {
    const name = prompt('Project name', project.name)
    if (name) run(() => api(`/projects/${project.id}`, 'PATCH', { name }))
  }

  function remove() {
    if (!confirm(`Delete "${project.name}" and everything in it?`)) return
    run(async () => {
      await api(`/projects/${project.id}`, 'DELETE')
      onDeleted()
    }, null)
  }

  return (
    <>
      <header>
        <h1>{project.name}</h1>
        <button onClick={rename}>Rename</button>
        <button className="danger" onClick={remove}>Delete</button>
      </header>
      <Report projectId={project.id} />
      <form className="row" onSubmit={addStory}>
        <input name="title" placeholder="New user story" required />
        <select name="priority" defaultValue="2">
          {Object.entries(PRIORITIES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <button>Add story</button>
      </form>
      <label>Show tasks:{' '}
        <select value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">All</option>
          <StatusOptions />
        </select>
      </label>
      {project.stories.map(story => (
        <Story key={story.id} story={story} users={users} run={run} filter={filter} />
      ))}
    </>
  )
}

const StatusOptions = () =>
  Object.entries(STATUSES).map(([v, l]) => <option key={v} value={v}>{l}</option>)

function Story({ story, users, run, filter }) {
  const update = data => run(() => api(`/stories/${story.id}`, 'PATCH', data))
  const done = story.tasks.filter(t => t.status === 'done').length

  function addTask(e) {
    e.preventDefault()
    const el = e.target
    const data = form(e)
    run(async () => {
      await api(`/stories/${story.id}/tasks`, 'POST', {
        title: data.title,
        assignee_id: Number(data.assignee_id) || null,
        due_date: data.due_date || null,
      })
      el.reset()
    })
  }

  return (
    <section className="card">
      <div className="row">
        <h3>{story.title}</h3>
        <span className="muted">{done}/{story.tasks.length} done</span>
        <select value={story.priority}
                onChange={e => update({ priority: Number(e.target.value) })}>
          {Object.entries(PRIORITIES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select value={story.status} onChange={e => update({ status: e.target.value })}>
          <StatusOptions />
        </select>
        <button onClick={() => {
          const title = prompt('Story title', story.title)
          if (title) update({ title })
        }}>Edit</button>
        <button className="danger" onClick={() =>
          confirm('Delete this story and its tasks?') &&
          run(() => api(`/stories/${story.id}`, 'DELETE'))}>Delete</button>
      </div>
      {story.tasks.filter(t => !filter || t.status === filter).map(task => (
        <Task key={task.id} task={task} users={users} run={run} />
      ))}
      <form className="row" onSubmit={addTask}>
        <input name="title" placeholder="New task" required />
        <select name="assignee_id"><UserOptions users={users} /></select>
        <input name="due_date" type="date" />
        <button>Add task</button>
      </form>
    </section>
  )
}

const UserOptions = ({ users }) => (
  <>
    <option value="">Unassigned</option>
    {users.map(u => <option key={u.id} value={u.id}>{u.username}</option>)}
  </>
)

function Task({ task, users, run }) {
  const update = data => run(() => api(`/tasks/${task.id}`, 'PATCH', data))
  return (
    <div className={`row task ${task.status}`}>
      <span className="title">{task.title}</span>
      {/* Save on blur, so a half-typed year is not sent to the server. */}
      <input type="date" key={task.due_date} defaultValue={task.due_date || ''}
             onBlur={e => e.target.value !== (task.due_date || '') &&
                          update({ due_date: e.target.value || null })} />
      <select value={task.assignee_id || ''}
              onChange={e => update({ assignee_id: Number(e.target.value) || null })}>
        <UserOptions users={users} />
      </select>
      <select value={task.status} onChange={e => update({ status: e.target.value })}>
        <StatusOptions />
      </select>
      <button onClick={() => {
        const title = prompt('Task title', task.title)
        if (title) update({ title })
      }}>Edit</button>
      <button className="danger" onClick={() =>
        confirm('Delete this task?') && run(() => api(`/tasks/${task.id}`, 'DELETE'))}>×</button>
    </div>
  )
}

function Report({ projectId }) {
  const [job, setJob] = useState(null)
  const [error, setError] = useState('')
  const waiting = job && (job.status === 'pending' || job.status === 'running')

  async function load(path, method) {
    try {
      setError('')
      setJob(await api(path, method))
    } catch (err) {
      setError(err.message)
    }
  }

  // Poll until the background worker finishes.
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => load(`/reports/${job.id}`), 1000)
    return () => clearTimeout(timer)
  }, [job])

  return (
    <div className="card">
      <button disabled={waiting}
              onClick={() => load(`/projects/${projectId}/reports`, 'POST')}>
        Generate progress report
      </button>
      {error && <p className="error">{error}</p>}
      {waiting && <p>Report {job.status}… (attempts: {job.attempts})</p>}
      {job?.status === 'failed' && <p className="error">{job.error}. Please try again.</p>}
      {job?.status === 'done' && (
        <>
          <p><strong>{job.result.completion_percent}% of tasks complete</strong></p>
          <progress value={job.result.completion_percent} max="100" />
          <p>Tasks: {Object.entries(STATUSES)
            .map(([k, l]) => `${l} ${job.result.tasks_by_status[k] || 0}`).join(' · ')}</p>
          <p>Overdue: {job.result.overdue_tasks.join(', ') || 'none'}</p>
        </>
      )}
    </div>
  )
}
