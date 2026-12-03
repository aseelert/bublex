# Homebrew formula for Bublex. The tap and the source come from GitHub (github.com/aseelert/bublex), cloned
# with git. Before publishing, replace the two placeholders (tag and revision) with a real release. The
# install itself was run for real against a local test tap; see packaging/homebrew/README.md (section
# "Testing locally").
class Bublex < Formula
  desc "Local-first AI notes assistant (FastAPI, React, Ollama, Milvus Lite)" # PLACEHOLDER
  homepage "https://github.com/aseelert/bublex"
  # A git url (not a tarball) with a tag and its commit: the tap and the source use the same git login.
  url "https://github.com/aseelert/bublex.git",
      using:    :git,
      tag:      "v1.0.0",                                       # PLACEHOLDER: the release tag
      revision: "0000000000000000000000000000000000000000"      # PLACEHOLDER: the full commit of that tag
  license :cannot_represent
  head "https://github.com/aseelert/bublex.git", branch: "main"

  depends_on "node"
  depends_on "python@3.11"
  depends_on "sqlite" # the pre-upgrade backup uses the sqlite3 command
  # Skip it with `brew install --without-ollama bublex` if you already run the Ollama desktop app.
  depends_on "ollama" => :recommended

  # Bublex was called Synaptik: the old formula and its `synaptik` command are replaced by this one.
  conflicts_with "synaptik", because: "bublex replaces synaptik (the formula was renamed)"

  def install
    # The same short commit the git checkout would show; also baked into the built frontend.
    commit = if build.head?
      Utils.git_short_head
    else
      stable.specs[:revision][0, 7]
    end

    # The whole app goes into libexec (inside the prefix). User data does NOT.
    libexec.install Dir["*"]
    (libexec/".app-git-commit").write commit

    # bin/bublex runs packaging/homebrew/bublex-wrapper.sh with this environment. The
    # wrapper maps BUBLEX_DATA_DIR (default ~/Library/Application Support/Bublex) to
    # DATABASE_URL, MILVUS_DATA_PATH, BACKUP_DIR, the run folder and the log folder.
    (bin/"bublex").write_env_script libexec/"packaging/homebrew/bublex-wrapper.sh",
      BUBLEX_INSTALL: "homebrew",
      BUBLEX_APP_DIR: libexec.to_s,
      APP_GIT_COMMIT: commit,
      APP_GIT_BRANCH: "release"
    # The old command name keeps working: `synaptik start` runs the same wrapper.
    bin.install_symlink "bublex" => "synaptik"
  end

  # The Python virtualenv and the frontend are built here and not in `install` on purpose: the pip
  # wheels (Pillow, onnxruntime, ...) and the npm packages ship prebuilt libraries, and Homebrew
  # rewrites the install names of every library in the keg right after `install`. That fails for
  # wheel libraries ("Updated load commands do not fit in the header") and makes `brew install`
  # exit with an error. Post-install steps run after that. The work is in post-install.sh.
  post_install_steps do
    run "{{libexec}}/packaging/homebrew/post-install.sh",
        args:           ["{{libexec}}", "{{HOMEBREW_PREFIX}}/opt/python@3.11/bin/python3.11",
                         "{{HOMEBREW_PREFIX}}/opt/node/bin"],
        network_access: true,
        writable_paths: ["{{libexec}}"]
  end

  # Starts the app with `brew services start bublex`. Same data folder as the CLI.
  service do
    run [opt_bin/"bublex", "foreground"]
    keep_alive false
    working_dir var
    log_path var/"log/bublex.log"
    error_log_path var/"log/bublex.log"
  end

  def caveats
    <<~EOS
      Bublex was called Synaptik. The old `synaptik` command still works (an alias of `bublex`), and your data is
      found automatically. To move from the old formula: brew uninstall synaptik && brew install bublex

      Your data lives OUTSIDE Homebrew, so upgrades and uninstalls never touch it:
        ~/Library/Application Support/Bublex   (change with BUBLEX_DATA_DIR)
        notes database, attachments, vector index, logs and backups
      `brew uninstall bublex` leaves that folder in place. Delete it yourself only if you want the data gone.

      Always back up before upgrading. Use:
        bublex upgrade
      It backs up SQLite AND Milvus to <data folder>/backups/pre-update/ and then runs
      `brew upgrade bublex`. The backup needs Bublex stopped (`bublex stop`) so the vector
      index is copied consistently. A plain `brew upgrade` skips that backup; run
      `bublex backup-before-upgrade` first.

      Ollama models are NOT downloaded for you. Pull what you need yourself, e.g.:
        ollama pull llama3.2
        ollama pull mxbai-embed-large
      Start the app with:  bublex start     (or: brew services start bublex)
      Then open:           http://localhost:5173   (bublex open)
    EOS
  end

  test do
    ENV["BUBLEX_DATA_DIR"] = testpath/"data"
    assert_match "backup-before-upgrade", shell_output("#{bin}/bublex help")
    assert_equal "#{testpath}/data", shell_output("#{bin}/bublex data-dir").strip
    # the virtualenv has the pinned data-format dependencies and the app imports
    system libexec/"backend/venv/bin/python", "-c", "import fastapi, pymilvus, milvus_lite, cryptography"
    milvus_lite = shell_output("#{libexec}/backend/venv/bin/python -c 'import importlib.metadata as m; " \
                               "print(m.version(\"milvus-lite\"))'")
    assert_match(/^2\./, milvus_lite)
    ENV["DATABASE_URL"] = "sqlite:///#{testpath}/data/structured/notes.db"
    ENV["MILVUS_DATA_PATH"] = testpath/"data/unstructured/milvus_data"
    ENV["BUBLEX_LOG_DIR"] = testpath/"data/logs"
    cd libexec/"backend" do
      system "venv/bin/python", "-c", "import app.main"
    end
    assert_path_exists libexec/"frontend/dist/index.html"
  end
end
