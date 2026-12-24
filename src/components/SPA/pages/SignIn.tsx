import { SignIn } from '@clerk/clerk-react';
import { useEffect, useState } from 'react';

const SignInPage = () => {
  const [isDarkMode, setIsDarkMode] = useState(() => {
    // Initialize from DOM class instead of localStorage
    return document.documentElement.classList.contains('dark');
  });

  useEffect(() => {
    // Listen for theme changes
    const handleThemeChange = () => {
      setIsDarkMode(document.documentElement.classList.contains('dark'));
    };

    // Listen for custom theme change events from Navbar
    window.addEventListener('themeChange', handleThemeChange);

    return () => {
      window.removeEventListener('themeChange', handleThemeChange);
    };
  }, []);

  return (
    <div className={`flex items-center justify-center ${isDarkMode ? 'bg-slate-950' : 'bg-gray-50'}`}>
      <div>
        <SignIn 
          appearance={{
            variables: {
              colorPrimary: '#2f6a48',
              colorBackground: isDarkMode ? '#131613' : '#fcfcf8',
              colorInputBackground: isDarkMode ? '#2a2f28' : '#f5f6f1',
              colorInputText: isDarkMode ? '#f5f6f1' : '#2a2f28',
              colorText: isDarkMode ? '#f5f6f1' : '#2a2f28',
              borderRadius: '0.5rem',
            },
            elements: {
              card: {
                backgroundColor: isDarkMode ? '#1c201b' : '#fcfcf8',
                boxShadow: isDarkMode 
                  ? '0 10px 25px -3px rgba(0, 0, 0, 0.5)' 
                  : '0 10px 25px -3px rgba(0, 0, 0, 0.1)',
              },
              formButtonPrimary: {
                backgroundColor: '#2f6a48',
                '&:hover': {
                  backgroundColor: '#255539',
                },
              },
            },
          }}
        />
      </div>
    </div>
  );
};

export default SignInPage;