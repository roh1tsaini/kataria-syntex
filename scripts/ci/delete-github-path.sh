# Deletes one GitHub API path with gh and treats an object that a concurrent
# cleanup already removed as success. The pipeline's housekeeping steps share
# this, so the 404 tolerance lives in one place.
#
# Needs GH_TOKEN and GH_REPO in the environment; the steps set both.
#
# Usage: delete_github_path <api-path> <label>
#   api-path: path below /repos/<owner>/<repo>, such as /actions/artifacts/12
#   label: what the object is, such as "Artifact 12"; it appears in the notice
#          and the error line, so the job log names what went wrong

delete_github_path() {
  local path="$1" label="$2" output
  if output=$(gh api --method DELETE "repos/$GH_REPO$path" 2>&1); then
    return 0
  fi
  case "$output" in
    *"HTTP 404"* | *"Not Found"*)
      echo "::notice::$label was already deleted."
      ;;
    *)
      printf '::error::%s could not be deleted: %s\n' "$label" "$output"
      return 1
      ;;
  esac
}
