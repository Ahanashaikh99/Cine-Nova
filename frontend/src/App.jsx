import { Link, Route, Routes } from 'react-router-dom'
import './App.css'
import AuthProvider from './auth/AuthProvider.jsx'
import Header from './components/Header.jsx'
import FavoritesProvider from './favorites/FavoritesProvider.jsx'
import FavoritesPage from './pages/FavoritesPage.jsx'
import TopPage from './pages/TopPage.jsx'

function NotFound() {
  return (
    <div className="page empty">
      <p>That page doesn't exist.</p>
      <Link to="/" className="button primary">
        Back to the top page
      </Link>
    </div>
  )
}

function App() {
  return (
    <AuthProvider>
      <FavoritesProvider>
        <div className="app">
          <Header />
          <main className="main">
            <Routes>
              <Route path="/" element={<TopPage />} />
              <Route path="/favorites" element={<FavoritesPage />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </main>
          <footer className="footer">
            This product uses the TMDb API but is not endorsed or certified by TMDb.
          </footer>
        </div>
      </FavoritesProvider>
    </AuthProvider>
  )
}

export default App
