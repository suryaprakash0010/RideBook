import React, { useState } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { AppProvider } from './context/AppContext';
import Navbar from './components/Navbar';
import ToastContainer from './components/ToastContainer';
import CookieBanner from './components/CookieBanner';
import HomePage from './pages/HomePage';
import LoginPage from './pages/LoginPage';
import SignupPage from './pages/SignupPage';
import ActivityPage from './pages/ActivityPage';
import WalletPage from './pages/WalletPage';
import AccountPage from './pages/AccountPage';
import HelpPage from './pages/HelpPage';
import NotFoundPage from './pages/NotFoundPage';

export default function App() {
  const [serviceTab, setServiceTab] = useState('ride');

  return (
    <AppProvider>
      <BrowserRouter>
        <div className="min-h-screen bg-white text-neutral-900 flex flex-col">
          <Navbar activeServiceTab={serviceTab} onServiceTabChange={setServiceTab} />
          <div className="flex-1">
            <Routes>
              <Route
                path="/"
                element={<HomePage serviceTab={serviceTab} onServiceTabChange={setServiceTab} />}
              />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/signup" element={<SignupPage />} />
              <Route path="/activity" element={<ActivityPage />} />
              <Route path="/wallet" element={<WalletPage />} />
              <Route path="/account" element={<AccountPage />} />
              <Route path="/help" element={<HelpPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </div>
          <ToastContainer />
          <CookieBanner />
        </div>
      </BrowserRouter>
    </AppProvider>
  );
}
