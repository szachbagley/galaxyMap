import './App.css'
import { useCallback, useState } from 'react'
import { Routes, Route } from 'react-router-dom'
import { Grid } from './components/Grid.tsx'
import { SearchPanel } from './components/SearchPanel.tsx'
import { SystemListPanel } from './components/SystemListPanel.tsx'
import { SystemDetailPage } from './pages/SystemDetailPage.tsx'

function HomeLayout() {
  const [highlightedCells, setHighlightedCells] = useState<Set<string>>(new Set())

  const handleHighlightedCellsChange = useCallback((cells: Set<string>) => {
    setHighlightedCells(cells)
  }, [])

  return (
    <div className="layout">
      <SearchPanel onHighlightedCellsChange={handleHighlightedCellsChange} />
      <div className="layout__grid">
        <Grid highlightedCells={highlightedCells} />
      </div>
      <SystemListPanel />
    </div>
  )
}

function App() {
  return (
    <Routes>
      <Route path="/" element={<HomeLayout />} />
      <Route path="/systems/:id" element={<SystemDetailPage />} />
    </Routes>
  )
}

export default App
