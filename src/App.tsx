import { Route, Routes } from 'react-router'
import { Shell } from './components/Shell'
import { Landing } from './pages/Landing'
import { Dashboard } from './pages/Dashboard'
import { Projects } from './pages/Projects'
import { ProjectDetail } from './pages/ProjectDetail'
import { CreateProject } from './pages/CreateProject'
import { Splits } from './pages/Splits'
import { CreateSplit } from './pages/CreateSplit'
import { Schedules } from './pages/Schedules'
import { CreateSchedule } from './pages/CreateSchedule'
import { Treasury } from './pages/Treasury'
import { ActivityPage } from './pages/Activity'
import { SettingsPage } from './pages/Settings'
import { NotFound } from './pages/NotFound'

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route element={<Shell />}>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/projects" element={<Projects />} />
        <Route path="/projects/new" element={<CreateProject />} />
        <Route path="/projects/:id" element={<ProjectDetail />} />
        <Route path="/splits" element={<Splits />} />
        <Route path="/splits/new" element={<CreateSplit />} />
        <Route path="/schedules" element={<Schedules />} />
        <Route path="/schedules/new" element={<CreateSchedule />} />
        <Route path="/treasury" element={<Treasury />} />
        <Route path="/activity" element={<ActivityPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}
