import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { WagmiProvider } from 'wagmi'
import * as Tooltip from '@radix-ui/react-tooltip'
import { BrowserRouter } from 'react-router'
import { wagmiConfig } from './lib/wagmi'
import { AppProvider } from './lib/app'
import { App } from './App'
import './index.css'

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 3_000, refetchOnWindowFocus: false } },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <AppProvider>
          <Tooltip.Provider>
            <BrowserRouter>
              <App />
            </BrowserRouter>
          </Tooltip.Provider>
        </AppProvider>
      </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
)
