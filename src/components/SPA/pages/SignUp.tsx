import { SignUp } from '@clerk/clerk-react';
import { useEffect, useState } from 'react';

const SignUpPage = () => {
  const [isDarkMode, setIsDarkMode] = useState(false);

  useEffect(() => {
    // Initial theme setup
    const savedTheme = localStorage.getItem('theme');
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const shouldUseDark = savedTheme === 'dark' || (!savedTheme && prefersDark);
    
    setIsDarkMode(shouldUseDark);

    // Listen for theme changes
    const handleThemeChange = () => {
      const currentTheme = localStorage.getItem('theme');
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const shouldUseDark = currentTheme === 'dark' || (!currentTheme && prefersDark);
      setIsDarkMode(shouldUseDark);
    };

    // Listen for storage changes (when theme is toggled in another tab/component)
    window.addEventListener('storage', handleThemeChange);
    
    // Listen for custom theme change events
    window.addEventListener('themeChange', handleThemeChange);

    return () => {
      window.removeEventListener('storage', handleThemeChange);
      window.removeEventListener('themeChange', handleThemeChange);
    };
  }, []);

  return (
    <div className={`flex items-center justify-center ${isDarkMode ? 'bg-slate-950' : 'bg-gray-50'}`}>
      <div>
        <SignUp 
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

export default SignUpPage;