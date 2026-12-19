import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { RequireRole, SessionProvider, homePathFor, useSession } from './features/auth/session';
import { NotificationProvider } from './features/notifications/NotificationContext';
import { AppShell } from './layouts/AppShell';
import { AccountProfilePage } from './pages/AccountProfilePage';
import { AdminAccountsPage } from './pages/AdminAccountsPage';
import { AdminTeamsPage } from './pages/AdminTeamsPage';
import { ChangePasswordPage } from './pages/ChangePasswordPage';
import { FinalSubmissionPage } from './pages/FinalSubmissionPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { LoginPage } from './pages/LoginPage';
import { MeetingsWorkspacePage } from './pages/MeetingsWorkspacePage';
import { MentorDashboardPage } from './pages/MentorDashboardPage';
import { MentorReviewInboxPage } from './pages/MentorReviewInboxPage';
import { MentorStudentDirectoryPage } from './pages/MentorStudentDirectoryPage';
import { MentorTeamsPage } from './pages/MentorTeamsPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ProgressWorkspacePage } from './pages/ProgressWorkspacePage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { StudentDashboardPage } from './pages/StudentDashboardPage';
import { StudentProfilePage } from './pages/StudentProfilePage';
import { StudentTeamPage } from './pages/StudentTeamPage';
import { TaskWorkspacePage } from './pages/TaskWorkspacePage';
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
        <NotificationProvider>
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
            <Route path="project" element={<StudentTeamPage />} />
            <Route path="team" element={<StudentTeamPage />} />
            <Route path="work" element={<TaskWorkspacePage role="student" />} />
            <Route path="work/:projectId" element={<TaskWorkspacePage role="student" />} />
            <Route path="milestones" element={<Navigate to="/student/work" replace />} />
            <Route path="milestones/:projectId" element={<Navigate to="/student/work" replace />} />
            <Route path="meetings" element={<MeetingsWorkspacePage role="student" />} />
            <Route path="schedule" element={<MeetingsWorkspacePage role="student" />} />
            <Route path="progress" element={<ProgressWorkspacePage role="student" />} />
            <Route path="final-submission" element={<FinalSubmissionPage role="student" />} />
            <Route path="profile" element={<StudentProfilePage />} />
            <Route path="notifications" element={<NotificationsPage />} />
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
            <Route path="home" element={<MentorDashboardPage />} />
            <Route path="students" element={<MentorStudentDirectoryPage />} />
            <Route path="teams" element={<MentorTeamsPage />} />
            <Route path="tasks" element={<TaskWorkspacePage role="mentor" />} />
            <Route path="tasks/:projectId" element={<TaskWorkspacePage role="mentor" />} />
            <Route path="milestones" element={<Navigate to="/mentor/tasks" replace />} />
            <Route path="milestones/:projectId" element={<Navigate to="/mentor/tasks" replace />} />
            <Route path="reviews" element={<MentorReviewInboxPage />} />
            <Route path="meetings" element={<MeetingsWorkspacePage role="mentor" />} />
            <Route path="schedule" element={<MeetingsWorkspacePage role="mentor" />} />
            <Route path="progress" element={<ProgressWorkspacePage role="mentor" />} />
            <Route path="evaluation" element={<ProgressWorkspacePage role="mentor" />} />
            <Route path="final-submissions" element={<FinalSubmissionPage role="mentor" />} />
            <Route path="profile" element={<AccountProfilePage />} />
            <Route path="notifications" element={<NotificationsPage />} />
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
            <Route path="projects" element={<AdminTeamsPage defaultTab="teams" />} />
            <Route path="teams" element={<AdminTeamsPage defaultTab="teams" />} />
            <Route path="tasks/:projectId" element={<TaskWorkspacePage role="admin" />} />
            <Route path="final-submissions/:projectId" element={<FinalSubmissionPage role="admin" />} />
            <Route path="milestones/:projectId" element={<Navigate to="/admin/projects" replace />} />
            <Route path="reports" element={<WorkspacePlaceholderPage title="Policies & Reports" description="Evaluation policies and institutional reports." />} />
            <Route path="settings" element={<AdminTeamsPage defaultTab="audit" />} />
            <Route path="profile" element={<AccountProfilePage />} />
            <Route path="notifications" element={<NotificationsPage />} />
          </Route>

          <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </NotificationProvider>
      </SessionProvider>
    </BrowserRouter>
  );
}
