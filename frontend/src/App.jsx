import './App.css'

function App() {
  return (
    <div className="app">
      <header className="header">
        <h1>Cine-Nova</h1>
        <p>Explore movies, powered by TMDb</p>
      </header>

      <main className="main">
        <section className="section">
          <h2>Search</h2>
          <p className="placeholder">Search bar goes here</p>
        </section>

        <section className="section">
          <h2>Filters</h2>
          <p className="placeholder">Filters go here</p>
        </section>

        <section className="section">
          <h2>Trending</h2>
          <p className="placeholder">Trending movies go here</p>
        </section>
      </main>
    </div>
  )
}

export default App
