import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { RequireRole, SessionProvider, homePathFor, useSession } from './features/auth/session';
import { AppShell } from './layouts/AppShell';
import { AdminAccountsPage } from './pages/AdminAccountsPage';
import { ChangePasswordPage } from './pages/ChangePasswordPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { StudentDashboardPage } from './pages/StudentDashboardPage';
import { StudentProfilePage } from './pages/StudentProfilePage';
import { WorkspacePlaceholderPage } from './pages/WorkspacePlaceholderPage';
import { LoadingState } from './components/ui';

function RootRedirect() {
  const { current } = useSession();
  if (current.state === 'loading') return <LoadingState label="Starting PROJEXA..." />;
  if (current.state === 'anonymous') return <Navigate to="/login" replace />;
  if (current.user.mustChangePassword) return <Navigate to="/change-password" replace />;
  return <Navigate to={homePathFor(current.user.role)} replace />;
}

export function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
        <Routes>
          <Route path="/" element={<RootRedirect />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/change-password" element={<ChangePasswordPage />} />

          {/* Student routes */}
          <Route
            path="/student"
            element={
              <RequireRole role="student">
                <AppShell />
              </RequireRole>
            }
          >
            <Route index element={<Navigate to="home" replace />} />
            <Route path="home" element={<StudentDashboardPage />} />
            <Route path="project" element={<WorkspacePlaceholderPage title="Team & Project" description="Team roster, mentor invitations, and project proposals." />} />
            <Route path="work" element={<WorkspacePlaceholderPage title="Tasks & Evidence" description="Certified project tasks, Kanban board, and evidence deliverables." />} />
            <Route path="schedule" element={<WorkspacePlaceholderPage title="Schedule" description="Academic calendar, meetings, journals, and attendance." />} />
            <Route path="progress" element={<WorkspacePlaceholderPage title="Progress & Reports" description="Provisional 40/40/20 evaluation and student reports." />} />
            <Route path="profile" element={<StudentProfilePage />} />
          </Route>

          {/* Mentor routes */}
          <Route
            path="/mentor"
            element={
              <RequireRole role="mentor">
                <AppShell />
              </RequireRole>
            }
          >
            <Route index element={<Navigate to="home" replace />} />
            <Route path="home" element={<WorkspacePlaceholderPage title="Mentor Home" description="Supervision overview, pending reviews, and team attention indicators." />} />
            <Route path="students" element={<WorkspacePlaceholderPage title="Student Directory" description="Discover eligible students and initiate consent-based team formation." />} />
            <Route path="teams" element={<WorkspacePlaceholderPage title="Teams & Proposals" description="Supervised teams, formation proposals, and invitations." />} />
            <Route path="reviews" element={<WorkspacePlaceholderPage title="Review Inbox" description="Pending proposals, tasks, evidence, milestones, and final reviews." />} />
            <Route path="schedule" element={<WorkspacePlaceholderPage title="Schedule" description="Meetings, attendance recording, and academic calendar." />} />
            <Route path="evaluation" element={<WorkspacePlaceholderPage title="Evaluation & Reports" description="Provisional progress analytics and mentor-scoped exports." />} />
          </Route>

          {/* Admin routes */}
          <Route
            path="/admin"
            element={
              <RequireRole role="admin">
                <AppShell />
              </RequireRole>
            }
          >
            <Route index element={<Navigate to="home" replace />} />
            <Route path="home" element={<WorkspacePlaceholderPage title="Admin Overview" description="Institution-wide academic health, sessions, and governance metrics." />} />
            <Route path="accounts" element={<AdminAccountsPage />} />
            <Route path="sessions" element={<WorkspacePlaceholderPage title="Academic Sessions" description="Configure academic sessions, eligible batches, and CSV imports." />} />
            <Route path="projects" element={<WorkspacePlaceholderPage title="Teams & Projects" description="Institution-wide registry, membership requests, and closures." />} />
            <Route path="reports" element={<WorkspacePlaceholderPage title="Policies & Reports" description="Evaluation policies and institutional reports." />} />
            <Route path="settings" element={<WorkspacePlaceholderPage title="Audit & Settings" description="Institution settings and append-only audit logs." />} />
          </Route>

          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </SessionProvider>
    </BrowserRouter>
  );
}
