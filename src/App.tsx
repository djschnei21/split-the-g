import { Navigate, Route, Routes } from "react-router-dom";
import Home from "./screens/Home.tsx";
import Join from "./screens/Join.tsx";
import Round from "./screens/Round.tsx";

export default function App() {
  return (
    <div className="app-shell">
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/join/:code?" element={<Join />} />
        <Route path="/room/:code" element={<Round />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
}
