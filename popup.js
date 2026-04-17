// popup.js

document.addEventListener('DOMContentLoaded', () => {
  // Elements
  const summarizeBtn = document.getElementById('summarize-btn');
  const settingsBtn = document.getElementById('settings-btn');
  const saveKeyBtn = document.getElementById('save-key-btn');
  const closeSettingsBtn = document.getElementById('close-settings-btn');

  const mainView = document.getElementById('main-view');
  const settingsView = document.getElementById('settings-view');
  const apiKeyInput = document.getElementById('api-key-input');

  const loading = document.getElementById('loading');
  const result = document.getElementById('result');
  const summaryList = document.getElementById('summary-list');
  const errorMsg = document.getElementById('error-msg');

  // Check if API key exists
  chrome.storage.local.get(['geminiApiKey'], (result) => {
    if (!result.geminiApiKey) {
      showSettings();
    }
  });

  // Event Listeners
  settingsBtn.addEventListener('click', showSettings);
  closeSettingsBtn.addEventListener('click', showMain);

  saveKeyBtn.addEventListener('click', () => {
    const key = apiKeyInput.value.trim();
    if (key) {
      chrome.storage.local.set({ geminiApiKey: key }, () => {
        apiKeyInput.value = '';
        showMain();
      });
    }
  });

  summarizeBtn.addEventListener('click', async () => {
    // Hide previous UI states
    result.classList.add('hidden');
    errorMsg.classList.add('hidden');

    // Check API Key first
    const data = await chrome.storage.local.get(['geminiApiKey']);
    const apiKey = data.geminiApiKey;
    
    if (apiKey) {
        console.log("Using API Key starting with:", apiKey.substring(0, 10) + "...");
    }

    if (!apiKey) {
      showError("Please set your Gemini API key in settings.");
      showSettings();
      return;
    }

    loading.classList.remove('hidden');
    summarizeBtn.disabled = true;

    try {
      // 1. Get the active tab
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

      // Prevent running on restricted URLs like chrome://
      if (tab.url.startsWith('chrome://') || tab.url.startsWith('edge://')) {
        throw new Error("Cannot capture browser internal pages.");
      }

      // 2. Capture visible tab as screenshot
      let dataUrl;
      try {
        dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 50 });
      } catch (e) {
        throw new Error("Failed to capture screen. If this is a local file, ensure 'Allow access to file URLs' is checked in your extension settings.");
      }

      if (!dataUrl) {
        throw new Error("Could not capture any meaningful image from this page.");
      }

      // Extract base64 part
      const base64Image = dataUrl.split(',')[1];

      // 3. Call Gemini API
      const summary = await getSummaryFromGemini(base64Image, apiKey);

      // 4. Display result
      displaySummary(summary);

    } catch (err) {
      showError(err.message || "An unexpected error occurred.");
    } finally {
      loading.classList.add('hidden');
      summarizeBtn.disabled = false;
    }
  });

  // --- Helper Functions ---

  function showSettings() {
    mainView.classList.add('hidden');
    settingsView.classList.remove('hidden');
  }

  function showMain() {
    settingsView.classList.add('hidden');
    mainView.classList.remove('hidden');
    errorMsg.classList.add('hidden');
  }

  function showError(msg) {
    errorMsg.textContent = msg;
    errorMsg.classList.remove('hidden');
  }

  function displaySummary(text) {
    summaryList.innerHTML = '';

    // Clean up markdown bullets if present and split by newline
    const lines = text.split('\n')
      .map(line => line.replace(/^[\*\-\•]\s*/, '').trim())
      .filter(line => line.length > 0);

    lines.forEach(line => {
      const li = document.createElement('li');
      li.textContent = line;
      summaryList.appendChild(li);
    });

    result.classList.remove('hidden');
  }



  // --- API Call ---
  async function getSummaryFromGemini(base64Image, apiKey) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${apiKey}`;

    const prompt = `You are a summarizing assistant. Extract the core information from the provided image/document and strictly output exactly 3 concise bullet points. No intro, no outro, just 3 bullet points.`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        contents: [{
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: "image/jpeg",
                data: base64Image
              }
            }
          ]
        }]
      })
    });

    if (!response.ok) {
      const errData = await response.json();
      console.error("API Error Response:", errData);
      
      // Specifically handle Quota and API Limits
      if (response.status === 429) {
        const errorMsg = errData.error?.message || "";
        
        if (errorMsg.includes("retry in")) {
            // This is a per-minute rate limit
            throw new Error("You are requesting too fast! Please wait a minute and try again.");
        } else {
            // This is a daily exhaustion limit
            throw new Error("You have completely exhausted your daily free API usage. Please try again tomorrow, or use a new API Key.");
        }
      }
      
      if (response.status === 400 && errData.error?.message?.includes("API key")) {
         throw new Error("Your API Key is incorrectly formatted. Please double check your settings.");
      }

      throw new Error("Failed to formulate summary via Gemini API.");
    }

    const data = await response.json();
    if (data.candidates && data.candidates[0].content.parts.length > 0) {
      return data.candidates[0].content.parts[0].text;
    } else {
      throw new Error("Unexpected response structure from API.");
    }
  }

});
