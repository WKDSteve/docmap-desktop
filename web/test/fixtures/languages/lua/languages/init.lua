---@module 'languages'
---@brief One function that calls another, in each language the page has a parser for.

local M = {}

---Grüße: the bytes before the code are more than its characters.
---@param name string
---@return string
local function trim(name)
  return (name:gsub("^%s+", ""))
end

---@param name string?
---@return string
function M.greet(name)
  if name and name ~= "" then
    return trim(name) -- TODO: ünïcode before a marker
  end
  return "–"
end

return M
