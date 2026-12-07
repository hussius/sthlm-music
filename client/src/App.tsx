import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import { BrowserRouter } from 'react-router-dom'
import { EventList } from './components/EventList'
import { FilterBar } from './components/FilterBar'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60000, // 60 seconds
    },
  },
})

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <div className="comic-page">
          <a className="skip-link" href="#events">Skip to events</a>
          <header className="masthead">
            <div className="title-panel">
              <div className="title-box">
                <p className="eyebrow" lang="ja">ストックホルム・ミュージック・イベント</p>
                <h1>Stockholm<br />Music Events</h1>
              </div>
              <span className="sound-effect" aria-hidden="true">ドドド</span>
            </div>
            <div className="intro-panel">
              <p className="speech-bubble">Your next live music adventure starts here!</p>
              <p className="timezone-note">All times in Stockholm<br />(CET/CEST)</p>
            </div>
          </header>
          <FilterBar />
          <main id="events" tabIndex={-1}>
            <EventList />
          </main>
          <footer className="page-footer">
            <span lang="ja">つづく…</span>
            <p>To be continued. See you at the next gig.</p>
          </footer>
        </div>
      </BrowserRouter>
      {import.meta.env.DEV && <ReactQueryDevtools initialIsOpen={false} />}
    </QueryClientProvider>
  )
}

export default App
