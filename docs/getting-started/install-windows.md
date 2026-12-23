# Install on Windows

This guide takes you from a fresh Windows computer to Bublex running in your browser. The commands are for **PowerShell**.

Not sure this is the right way for you? [Which way to install](choose-install.md) compares all ways.

!!! note "No start script on Windows"
    `scripts/bublex.sh` is a script for macOS and Linux. On Windows you start the backend and the web interface yourself, in two PowerShell windows. Step 6 shows how.

Have a look at the [Requirements](requirements.md) first: you need a few GB of free disk space for the AI models, and 16 GB of memory is recommended.

## 1. Install the tools

=== "With winget"

    ```powershell
    winget install Python.Python.3.11
    winget install OpenJS.NodeJS.LTS
    winget install Git.Git
    ```

    Close and reopen PowerShell afterwards, so the new commands are found.

=== "Manual downloads"

    - **Python 3.11**: [python.org/downloads](https://www.python.org/downloads/). Tick **Add Python to PATH** in the installer.
    - **Node.js 18 or newer (LTS)**: [nodejs.org](https://nodejs.org/)
    - **Git**: [git-scm.com](https://git-scm.com/)

**Ollama:** download *Ollama for Windows* from [ollama.com](https://ollama.com) and run the installer. It then runs in the background at `http://localhost:11434`.

Check that everything is there:

```powershell
python --version    # 3.11.x
node --version      # v18 or newer
git --version
ollama --version
```

## 2. Get the code

Put Bublex in a folder you will keep, for example `GitHub` in your user folder. Do not move or rename it later: your data (`database\`) lives inside it.

```powershell
mkdir $HOME\GitHub -ErrorAction SilentlyContinue
cd $HOME\GitHub
git clone https://github.com/aseelert/bublex.git
cd bublex
```

## 3. Set up the backend

Create the Python environment at `backend\venv` and install the packages:

```powershell
py -3.11 -m venv backend\venv
backend\venv\Scripts\activate
python -m pip install --upgrade pip
pip install -r backend\requirements.txt
```

Check that the environment uses Python 3.11:

```powershell
python --version    # Python 3.11.x
where python        # ...\bublex\backend\venv\Scripts\python.exe
```

!!! warning "`activate` is blocked?"
    If PowerShell refuses to run the activation script, allow local scripts for your user once and try again:

    ```powershell
    Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
    ```

## 4. Set up the web interface

```powershell
cd frontend
npm install
cd ..
```

## 5. Download the AI models

```powershell
ollama pull llama3.2            # writes summaries, rewrites and answers
ollama pull mxbai-embed-large   # search by meaning
ollama list
```

You can pick another writing model later in **Settings → AI & prompts**. Keep `mxbai-embed-large` for search.

## 6. Start Bublex

Open **two PowerShell windows** in the Bublex folder.

=== "Window 1: backend"

    ```powershell
    cd backend
    venv\Scripts\activate
    python -m uvicorn app.main:app --reload --port 8000
    ```

=== "Window 2: web interface"

    ```powershell
    cd frontend
    npm run dev
    ```

Keep both windows open while you use Bublex. `Ctrl+C` in a window stops that part.

!!! note "Other ports"
    For the web interface use `npm run dev -- --port 5174`; for the backend change `--port 8000`.

## 7. Open the app

Open **<http://localhost:5173>**. On the first start Bublex asks [where to keep your data and backups](starter-databases.md#choose-where-your-data-lives), then offers example data or an empty start. Then follow the [Quick start](quickstart.md).

## If something goes wrong

!!! warning "`py` or `python` is not found"
    Python was not added to PATH. Run the python.org installer again, tick **Add Python to PATH**, and reopen PowerShell.

!!! note "A port is in use"
    Start the affected part on another port (see above) and open the matching address.

!!! tip "AI features show an error"
    Check that Ollama is running (it starts from the Start menu) and that both models are downloaded. More help is in [Troubleshooting](../troubleshooting.md).

## Next step

Continue with the **[Quick start](quickstart.md)**.
