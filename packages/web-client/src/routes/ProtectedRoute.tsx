import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "../auth/AuthContext.js";

export function ProtectedRoute() {
  const { username, restoring } = useAuth();
  // account-stay-signed-in: a kept device is being signed back in; the form would only flash
  if (!username && restoring) return null;
  if (!username) return <Navigate to="/login" replace />;
  return <Outlet />;
}
