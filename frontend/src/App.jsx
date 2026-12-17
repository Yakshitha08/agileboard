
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
    <div className="login-page">
      <form className="card login" onSubmit={submit}>
        <div className="brand-mark">A</div>
        <p className="eyebrow">TEAM WORKSPACE</p>
        <h1>AgileBoard</h1>
        <p className="login-subtitle">
          Plan projects, organize tasks and keep your team moving forward.
        </p>

        <label>Username</label>
        <input name="username" placeholder="Enter your username" required />

        <label>Password</label>
        <input name="password" type="password" placeholder="Password (min 8)" required />

        {isNew && (
          <>
            <label>Team code</label>
            <input name="team_code" type="password" placeholder="Enter team code" required />
          </>
        )}

        {error && <p className="error">{error}</p>}

        <button className="primary-button">
          {isNew ? 'Create account' : 'Log in to AgileBoard'}
        </button>

        <button
          type="button"
          className="link"
          onClick={() => { setIsNew(!isNew); setError('') }}
        >
          {isNew ? 'Already have an account? Log in' : 'New here? Create an account'}
        </button>
      </form>
    </div>
  )
}

function Workspace({ user }) {
  const [projects, setProjects] = useState([])
  const [users, setUsers] = useState([])
  const [project, setProject] = useState(null)
  const [error, setError] = useState('')

  const open = useCallback(async id => setProject(await api(`/projects/${id}`)), [])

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
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark small">A</div>
          <span>Agile<span className="brand-accent">Board</span></span>
        </div>

        <div className="sidebar-section">
          <p className="sidebar-label">WORKSPACE</p>
          <p className="sidebar-heading">My Projects</p>

          <div className="project-list">
            {projects.map(p => (
              <button
                key={p.id}
                className={p.id === project?.id ? 'item active' : 'item'}
                onClick={() => run(async () => {}, p.id)}
              >
                <span className="project-dot" />
                <span className="project-name">{p.name}</span>
              </button>
            ))}
            {projects.length === 0 && (
              <p className="sidebar-empty">No projects yet</p>
            )}
          </div>
        </div>

        <form className="new-project-form" onSubmit={addProject}>
          <input name="name" placeholder="New project name" required />
          <button className="primary-button">+ Add project</button>
        </form>

        <div className="sidebar-bottom">
          <div className="avatar">{user.charAt(0).toUpperCase()}</div>
          <div className="user-info">
            <strong>{user}</strong>
            <span>Team member</span>
          </div>
          <button className="logout-button" onClick={logout} title="Log out">
            ↗
          </button>
        </div>
      </aside>

      <main className="main-content">
        <div className="topbar">
          <div>
            <p className="eyebrow">PROJECT WORKSPACE</p>
            <h1>{project ? project.name : 'Welcome to AgileBoard'}</h1>
            <p className="page-subtitle">
              {project
                ? 'Manage your stories, tasks and team progress.'
                : 'Select a project or create one to get started.'}
            </p>
          </div>

          {project && (
            <div className="topbar-actions">
              <span className="workspace-badge">● Active workspace</span>
              <button className="secondary-button" onClick={() => {
                const name = prompt('Project name', project.name)
                if (name) run(() => api(`/projects/${project.id}`, 'PATCH', { name }))
              }}>
                Rename
              </button>
              <button className="danger-button" onClick={() => {
                if (!confirm(`Delete "${project.name}" and everything in it?`)) return
                run(async () => {
                  await api(`/projects/${project.id}`, 'DELETE')
                  setProject(null)
                }, null)
              }}>
                Delete
              </button>
            </div>
          )}
        </div>

        {error && <p className="error error-banner">{error}</p>}

        {project ? (
          <Board key={project.id} project={project} users={users} run={run} />
        ) : (
          <div className="empty-state card">
            <div className="empty-icon">▦</div>
            <h2>Your workspace starts here</h2>
            <p>Create a project using the sidebar to organize your team's work.</p>
          </div>
        )}
      </main>
    </div>
  )
}

function Board({ project, users, run }) {
  const [filter, setFilter] = useState('')

  const stories = project.stories || []
  const tasks = stories.flatMap(story => story.tasks || [])
  const completed = tasks.filter(task => task.status === 'done').length
  const inProgress = tasks.filter(task => task.status === 'in_progress').length
  const completion = tasks.length ? Math.round(completed / tasks.length * 100) : 0

  function addStory(e) {
    e.preventDefault()
    const el = e.target
    const data = form(e)
    run(async () => {
      await api(`/projects/${project.id}/stories`, 'POST', {
        ...data,
        priority: Number(data.priority)
      })
      el.reset()
    })
  }

  return (
    <>
      <div className="stats-grid">
        <StatCard label="Total stories" value={stories.length} detail="In this project" icon="▤" />
        <StatCard label="Total tasks" value={tasks.length} detail="Across all stories" icon="☷" />
        <StatCard label="In progress" value={inProgress} detail="Currently active" icon="◷" />
        <StatCard label="Completed" value={completed} detail={`${completion}% completion`} icon="✓" />
      </div>

      <div className="overview-card card">
        <div className="overview-heading">
          <div>
            <p className="eyebrow">PROJECT OVERVIEW</p>
            <h3>Overall progress</h3>
          </div>
          <span className="completion-value">{completion}%</span>
        </div>
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${completion}%` }} />
        </div>
        <p className="muted">{completed} of {tasks.length} tasks completed</p>
      </div>

      <Report projectId={project.id} />

      <div className="section-heading">
        <div>
          <p className="eyebrow">ORGANIZE YOUR WORK</p>
          <h2>User stories</h2>
        </div>
        <span className="count-badge">{stories.length} stories</span>
      </div>

      <form className="story-form card" onSubmit={addStory}>
        <input name="title" placeholder="Enter a new user story..." required />
        <select name="priority" defaultValue="2">
          {Object.entries(PRIORITIES).map(([v, l]) => (
            <option key={v} value={v}>{l} priority</option>
          ))}
        </select>
        <button className="primary-button">+ Add story</button>
      </form>

      <div className="filter-bar">
        <label htmlFor="task-filter">Filter tasks</label>
        <select id="task-filter" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">All tasks</option>
          <StatusOptions />
        </select>
      </div>

      {stories.length === 0 ? (
        <div className="empty-state card">
          <div className="empty-icon">☷</div>
          <h3>No user stories yet</h3>
          <p>Add your first user story to start organizing tasks.</p>
        </div>
      ) : (
        <div className="story-list">
          {stories.map(story => (
            <Story key={story.id} story={story} users={users} run={run} filter={filter} />
          ))}
        </div>
      )}
    </>
  )
}

function StatCard({ label, value, detail, icon }) {
  return (
    <div className="stat-card card">
      <div className="stat-top">
        <span>{label}</span>
        <span className="stat-icon">{icon}</span>
      </div>
      <strong className="stat-value">{value}</strong>
      <span className="stat-detail">{detail}</span>
    </div>
  )
}

const StatusOptions = () =>
  Object.entries(STATUSES).map(([v, l]) => (
    <option key={v} value={v}>{l}</option>
  ))

function Story({ story, users, run, filter }) {
  const update = data => run(() => api(`/stories/${story.id}`, 'PATCH', data))
  const tasks = story.tasks || []
  const done = tasks.filter(t => t.status === 'done').length
  const percent = tasks.length ? Math.round(done / tasks.length * 100) : 0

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
    <section className="story-card card">
      <div className="story-header">
        <div className="story-title-area">
          <span className="story-symbol">S</span>
          <div>
            <h3>{story.title}</h3>
            <span className="muted">{done} of {tasks.length} tasks completed</span>
          </div>
        </div>

        <div className="story-actions">
          <span className={`priority priority-${PRIORITIES[story.priority]?.toLowerCase()}`}>
            {PRIORITIES[story.priority]}
          </span>
          <select aria-label="Story priority" value={story.priority}
            onChange={e => update({ priority: Number(e.target.value) })}>
            {Object.entries(PRIORITIES).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
          <select aria-label="Story status" value={story.status}
            onChange={e => update({ status: e.target.value })}>
            <StatusOptions />
          </select>
          <button className="icon-button" title="Edit story" onClick={() => {
            const title = prompt('Story title', story.title)
            if (title) update({ title })
          }}>✎</button>
          <button className="icon-button delete-icon" title="Delete story" onClick={() =>
            confirm('Delete this story and its tasks?') &&
            run(() => api(`/stories/${story.id}`, 'DELETE'))}>×</button>
        </div>
      </div>

      <div className="story-progress">
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${percent}%` }} />
        </div>
        <span>{percent}%</span>
      </div>

      <div className="task-list">
        {tasks.filter(t => !filter || t.status === filter).map(task => (
          <Task key={task.id} task={task} users={users} run={run} />
        ))}
        {tasks.length > 0 && tasks.filter(t => !filter || t.status === filter).length === 0 && (
          <p className="muted no-tasks">No tasks match this filter.</p>
        )}
      </div>

      <form className="task-form" onSubmit={addTask}>
        <input name="title" placeholder="+ Add a task..." required />
        <select name="assignee_id" aria-label="Assign task">
          <UserOptions users={users} />
        </select>
        <input name="due_date" type="date" aria-label="Due date" />
        <button className="secondary-button">Add task</button>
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
    <div className={`task-row ${task.status}`}>
      <span className={`task-status-dot ${task.status}`} />
      <span className="task-title">{task.title}</span>

      <input
        className="task-date"
        type="date"
        key={task.due_date}
        defaultValue={task.due_date || ''}
        aria-label="Task due date"
        onBlur={e => e.target.value !== (task.due_date || '') &&
          update({ due_date: e.target.value || null })}
      />

      <select
        className="task-assignee"
        value={task.assignee_id || ''}
        aria-label="Task assignee"
        onChange={e => update({ assignee_id: Number(e.target.value) || null })}
      >
        <UserOptions users={users} />
      </select>

      <select
        className={`status-select status-${task.status}`}
        value={task.status}
        aria-label="Task status"
        onChange={e => update({ status: e.target.value })}
      >
        <StatusOptions />
      </select>

      <button className="icon-button" title="Edit task" onClick={() => {
        const title = prompt('Task title', task.title)
        if (title) update({ title })
      }}>✎</button>

      <button className="icon-button delete-icon" title="Delete task" onClick={() =>
        confirm('Delete this task?') &&
        run(() => api(`/tasks/${task.id}`, 'DELETE'))}>×</button>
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

  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => load(`/reports/${job.id}`), 1000)
    return () => clearTimeout(timer)
  }, [job])

  return (
    <div className="report-card card">
      <div className="report-info">
        <div className="report-icon">↗</div>
        <div>
          <h3>Project progress report</h3>
          <p className="muted">Generate a summary of tasks, completion and overdue work.</p>
        </div>
      </div>

      <button className="primary-button" disabled={waiting}
        onClick={() => load(`/projects/${projectId}/reports`, 'POST')}>
        {waiting ? 'Generating...' : 'Generate report'}
      </button>

      {error && <p className="error">{error}</p>}
      {waiting && <p className="report-message">Report {job.status}... (attempts: {job.attempts})</p>}

      {job?.status === 'failed' && (
        <p className="error">{job.error}. Please try again.</p>
      )}

      {job?.status === 'done' && (
        <div className="report-result">
          <div className="report-result-heading">
            <strong>Report generated successfully</strong>
            <span>{job.result.completion_percent}% complete</span>
          </div>
          <progress value={job.result.completion_percent} max="100" />
          <p>Tasks: {Object.entries(STATUSES)
            .map(([k, l]) => `${l}: ${job.result.tasks_by_status[k] || 0}`).join(' · ')}</p>
          <p>Overdue: {job.result.overdue_tasks.join(', ') || 'None'}</p>
        </div>
      )}
    </div>
  )
}
