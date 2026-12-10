package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/creack/pty"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

type AuthResult struct {
	Token string `json:"token"`
	Email string `json:"email"`
	Role  string `json:"role,omitempty"`
}

type ProxmoxNode struct {
	Name       string `json:"name"`
	HostURI    string `json:"host_uri"`
	Status     string `json:"status"`
	Version    string `json:"version,omitempty"`
	TotalVMs   int    `json:"total_vms"`
	RunningVMs int    `json:"running_vms"`
	Templates  int    `json:"templates"`
}

type VMConnection struct {
	TargetVMID string `json:"target_vm_id"`
	LocalNIC   string `json:"local_nic"`
	TargetNIC  string `json:"target_nic"`
}

type VM struct {
	ID            uint64         `json:"id"`
	UUID          string         `json:"uuid,omitempty"`
	Name          string         `json:"name"`
	Type          string         `json:"type,omitempty"`
	Status        string         `json:"status,omitempty"`
	RAM           int            `json:"ram_mb,omitempty"`
	Node          string         `json:"node,omitempty"`
	Owner         string         `json:"owner,omitempty"`
	IPAddress     string         `json:"ip_address,omitempty"`
	ConfiguredIP  string         `json:"configured_ip,omitempty"`
	Gateway       string         `json:"gateway,omitempty"`
	IsVulnerable  bool           `json:"is_vulnerable,omitempty"`
	Category      string         `json:"category,omitempty"`
	CVEID         string         `json:"cve_id,omitempty"`
	CVSS          string         `json:"cvss,omitempty"`
	Port          int            `json:"port,omitempty"`
	ExploitHint   string         `json:"exploit_hint,omitempty"`
	ExploitDoc    string         `json:"exploit_doc,omitempty"`
	ProjectID     string         `json:"project_id,omitempty"`
	ProjectName   string         `json:"project_name,omitempty"`
	ProjectColor  string         `json:"project_color,omitempty"`
	Networks      []string       `json:"networks,omitempty"`
	AvailableNICs []string       `json:"available_nics,omitempty"`
	Connections   []VMConnection `json:"connections,omitempty"`
	HasInternet   bool           `json:"has_internet"`
	IsAttacker    bool           `json:"is_attacker"`
}

type Template struct {
	ID   uint64 `json:"id"`
	UUID string `json:"uuid,omitempty"`
	Name string `json:"name"`
	Node string `json:"node,omitempty"`
}

func vmMatches(vm VM, id string) bool {
	return fmt.Sprintf("%d", vm.ID) == id || vm.UUID == id || vm.Name == id
}

func (a *App) getNumericVMID(id string) (int, string, error) {
	for _, vm := range a.vms {
		if vmMatches(vm, id) {
			return int(vm.ID), vm.Name, nil
		}
	}
	if num, err := strconv.Atoi(id); err == nil {
		return num, id, nil
	}
	return 0, "", fmt.Errorf("VM %s not found", id)
}

type App struct {
	ctx              context.Context
	vms              []VM
	templates        []Template
	nodes            []ProxmoxNode
	consoleModeID    string
	consoleModeVM    string
	consoleModeToken string
	ptyFile          *os.File
	config           AppConfig
	backendURL       string
	authToken        string
	userEmail        string
	userRole         string
	mu               sync.RWMutex
}

func NewApp() *App {
	consoleID := ""
	consoleVM := ""
	consoleToken := ""
	configArg := ""
	args := os.Args
	for i, arg := range args {
		if arg == "--console" && i+1 < len(args) {
			consoleID = args[i+1]
		}
		if arg == "--name" && i+1 < len(args) {
			consoleVM = args[i+1]
		}
		if arg == "--token" && i+1 < len(args) {
			consoleToken = args[i+1]
		}
		if (arg == "--config" || arg == "-config") && i+1 < len(args) {
			configArg = args[i+1]
		}
	}
	if consoleVM == "" {
		consoleVM = consoleID
	}

	cfg, err := LoadConfig(configArg)
	if err != nil {
		fmt.Printf("[App] Warning: failed to load config.json: %v, using default config\n", err)
		cfg = DefaultConfig()
	}

	backendURL := cfg.BackendURL
	if envBackend := os.Getenv("BACKEND_URL"); envBackend != "" {
		backendURL = envBackend
	}

	return &App{
		consoleModeID:    consoleID,
		consoleModeVM:    consoleVM,
		consoleModeToken: consoleToken,
		config:           cfg,
		backendURL:       backendURL,
		vms:              []VM{},
		templates:        []Template{},
	}
}

func (a *App) GetLaunchedConsoleVM() string {
	return a.consoleModeVM
}

func (a *App) GetConsoleParams() map[string]string {
	return map[string]string{
		"id":    a.consoleModeID,
		"name":  a.consoleModeVM,
		"token": a.consoleModeToken,
	}
}

func (a *App) GetBackendURL() string {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.backendURL
}

// GetAppConfig returns the loaded configuration.
func (a *App) GetAppConfig() AppConfig {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.config
}

// GetConfigPath returns the absolute path of the loaded config.json.
func (a *App) GetConfigPath() string {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.config.ConfigPath
}

// SaveAppConfig updates and saves the app configuration to config.json.
func (a *App) SaveAppConfig(newCfg AppConfig) (bool, error) {
	a.mu.Lock()
	defer a.mu.Unlock()

	if newCfg.ConfigPath == "" {
		newCfg.ConfigPath = a.config.ConfigPath
	}

	applyConfigEnvironment(&newCfg)
	if err := SaveConfig(newCfg); err != nil {
		return false, err
	}

	a.config = newCfg
	a.backendURL = newCfg.BackendURL
	return true, nil
}

// SwitchEnvironment activates an environment profile from config.json (e.g. "lab", "local", "staging").
func (a *App) SwitchEnvironment(envName string) (AppConfig, error) {
	a.mu.Lock()
	defer a.mu.Unlock()

	profile, ok := a.config.Environments[envName]
	if !ok {
		return a.config, fmt.Errorf("environment '%s' is not defined in config.json", envName)
	}

	a.config.Environment = envName
	if profile.BackendURL != "" {
		a.config.BackendURL = profile.BackendURL
		a.backendURL = profile.BackendURL
	}

	applyConfigEnvironment(&a.config)
	if err := SaveConfig(a.config); err != nil {
		return a.config, fmt.Errorf("failed to save configuration after switching environment: %w", err)
	}

	return a.config, nil
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	// Clean up any .old binary left over from previous self-update
	if execPath, err := os.Executable(); err == nil {
		if resolved, err := filepath.EvalSymlinks(execPath); err == nil {
			_ = os.Remove(resolved + ".old")
		}
	}
}

func (a *App) GetVMs(token string) ([]VM, error) {
	if token == "" {
		token = a.authToken
	}
	if token == "" {
		return []VM{}, fmt.Errorf("unauthorized: missing token")
	}

	req, err := http.NewRequest("GET", a.backendURL+"/vms", nil)
	if err != nil {
		return []VM{}, err
	}
	req.Header.Set("Authorization", token)

	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return []VM{}, fmt.Errorf("failed to reach backend at %s: %v", a.backendURL, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusUnauthorized {
		return []VM{}, fmt.Errorf("session expired or unauthorized")
	}
	if resp.StatusCode != http.StatusOK {
		return []VM{}, fmt.Errorf("failed to fetch VMs: status %d", resp.StatusCode)
	}

	var fetchedVMs []VM
	if err := json.NewDecoder(resp.Body).Decode(&fetchedVMs); err != nil {
		return []VM{}, fmt.Errorf("failed to parse VMs: %w", err)
	}
	if fetchedVMs == nil {
		fetchedVMs = []VM{}
	}

	a.vms = fetchedVMs
	return fetchedVMs, nil
}

func (a *App) GetTemplates(token string) ([]Template, error) {
	if token == "" {
		token = a.authToken
	}
	if token == "" {
		return []Template{}, fmt.Errorf("unauthorized: missing token")
	}

	req, err := http.NewRequest("GET", a.backendURL+"/vms/templates", nil)
	if err != nil {
		return []Template{}, err
	}
	req.Header.Set("Authorization", token)

	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return []Template{}, fmt.Errorf("failed to reach backend at %s: %v", a.backendURL, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusUnauthorized {
		return []Template{}, fmt.Errorf("session expired or unauthorized")
	}
	if resp.StatusCode != http.StatusOK {
		return []Template{}, fmt.Errorf("failed to fetch templates: status %d", resp.StatusCode)
	}

	var fetchedTemplates []Template
	if err := json.NewDecoder(resp.Body).Decode(&fetchedTemplates); err != nil {
		return []Template{}, fmt.Errorf("failed to parse templates: %w", err)
	}
	if fetchedTemplates == nil {
		fetchedTemplates = []Template{}
	}
	a.templates = fetchedTemplates
	return fetchedTemplates, nil
}

func (a *App) StartVM(id string) (string, error) {
	vmid, vmName, err := a.getNumericVMID(id)
	if err != nil {
		return "", err
	}
	if a.authToken == "" {
		return "", fmt.Errorf("unauthorized: missing token")
	}

	payload := map[string]int{"id": vmid}
	bodyBytes, _ := json.Marshal(payload)
	req, err := http.NewRequest("POST", a.backendURL+"/vms/start", bytes.NewBuffer(bodyBytes))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", a.authToken)

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("failed to reach backend at %s: %v", a.backendURL, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		var errData struct {
			Error string `json:"error"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&errData)
		if errData.Error != "" {
			return "", fmt.Errorf("start failed: %s", errData.Error)
		}
		return "", fmt.Errorf("failed to start VM (status %d)", resp.StatusCode)
	}

	return fmt.Sprintf("Successfully started %s", vmName), nil
}

func (a *App) StopVM(id string) (string, error) {
	vmid, vmName, err := a.getNumericVMID(id)
	if err != nil {
		return "", err
	}
	if a.authToken == "" {
		return "", fmt.Errorf("unauthorized: missing token")
	}

	payload := map[string]int{"id": vmid}
	bodyBytes, _ := json.Marshal(payload)
	req, err := http.NewRequest("POST", a.backendURL+"/vms/stop", bytes.NewBuffer(bodyBytes))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", a.authToken)

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("failed to reach backend at %s: %v", a.backendURL, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		var errData struct {
			Error string `json:"error"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&errData)
		if errData.Error != "" {
			return "", fmt.Errorf("stop failed: %s", errData.Error)
		}
		return "", fmt.Errorf("failed to stop VM (status %d)", resp.StatusCode)
	}

	return fmt.Sprintf("Successfully stopped %s", vmName), nil
}

func (a *App) DeleteVM(id string) (string, error) {
	vmid, vmName, err := a.getNumericVMID(id)
	if err != nil {
		return "", err
	}
	if a.authToken == "" {
		return "", fmt.Errorf("unauthorized: missing token")
	}

	payload := map[string]int{"id": vmid}
	bodyBytes, _ := json.Marshal(payload)
	req, err := http.NewRequest("POST", a.backendURL+"/vms/delete", bytes.NewBuffer(bodyBytes))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", a.authToken)

	client := &http.Client{Timeout: 60 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("failed to reach backend at %s: %v", a.backendURL, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		var errData struct {
			Error string `json:"error"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&errData)
		if errData.Error != "" {
			return "", fmt.Errorf("delete failed: %s", errData.Error)
		}
		return "", fmt.Errorf("failed to delete VM (status %d)", resp.StatusCode)
	}

	return fmt.Sprintf("Successfully deleted %s", vmName), nil
}

func (a *App) OpenConsole(id string) (string, error) {
	vmid, vmName, err := a.getNumericVMID(id)
	if err != nil {
		return "", err
	}

	executable, err := os.Executable()
	if err != nil {
		return "", fmt.Errorf("failed to get executable path: %v", err)
	}

	cmd := exec.Command(executable,
		"--console", fmt.Sprintf("%d", vmid),
		"--name", vmName,
		"--token", a.authToken,
	)
	cmd.Env = append(os.Environ(),
		"BACKEND_URL="+a.backendURL,
		"LAB411_CONFIG="+a.config.ConfigPath,
	)
	err = cmd.Start()
	if err != nil {
		return "", fmt.Errorf("failed to open console window: %v", err)
	}

	return fmt.Sprintf("Console opened for %s", vmName), nil
}

func (a *App) CreateVMFromTemplate(name string, templateID string) (*VM, error) {
	if name == "" {
		return nil, fmt.Errorf("VM name cannot be empty")
	}
	if a.authToken == "" {
		return nil, fmt.Errorf("unauthorized: missing token")
	}

	var selectedTplID int
	var selectedNode string

	if strings.Contains(templateID, ":") {
		parts := strings.SplitN(templateID, ":", 2)
		if _, err := strconv.Atoi(parts[0]); err != nil {
			selectedNode = parts[0]
			if id, err := strconv.Atoi(parts[1]); err == nil {
				selectedTplID = id
			}
		} else {
			if id, err := strconv.Atoi(parts[0]); err == nil {
				selectedTplID = id
			}
		}
	} else if id, err := strconv.Atoi(templateID); err == nil {
		selectedTplID = id
	}

	if selectedTplID == 0 {
		for _, tpl := range a.templates {
			if fmt.Sprintf("%d", tpl.ID) == templateID || tpl.Name == templateID || tpl.UUID == templateID || fmt.Sprintf("%s:%d", tpl.Node, tpl.ID) == templateID || fmt.Sprintf("%d:%s", tpl.ID, tpl.Name) == templateID {
				selectedTplID = int(tpl.ID)
				if selectedNode == "" {
					selectedNode = tpl.Node
				}
				break
			}
		}
	}

	if selectedNode == "" {
		for _, tpl := range a.templates {
			if int(tpl.ID) == selectedTplID {
				selectedNode = tpl.Node
				break
			}
		}
	}

	if selectedTplID == 0 {
		return nil, fmt.Errorf("invalid template ID: %s", templateID)
	}

	payload := map[string]interface{}{
		"name":        name,
		"template_id": selectedTplID,
	}
	if selectedNode != "" {
		payload["node"] = selectedNode
	}
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("failed to encode create VM request: %w", err)
	}

	req, err := http.NewRequest("POST", a.backendURL+"/vms/create", bytes.NewBuffer(bodyBytes))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", a.authToken)

	client := &http.Client{Timeout: 15 * time.Minute}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("failed to reach backend at %s: %v", a.backendURL, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		var errData struct {
			Error string `json:"error"`
		}
		if json.NewDecoder(resp.Body).Decode(&errData) == nil && errData.Error != "" {
			return nil, fmt.Errorf("%s", errData.Error)
		}
		if resp.StatusCode == http.StatusUnauthorized {
			return nil, fmt.Errorf("session expired or unauthorized")
		}
		if resp.StatusCode == http.StatusBadRequest {
			return nil, fmt.Errorf("invalid VM creation request")
		}
		return nil, fmt.Errorf("failed to create VM: status %d", resp.StatusCode)
	}

	var respData struct {
		UUID      string `json:"uuid"`
		VMID      uint64 `json:"vmid"`
		ProjectID string `json:"project_id"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&respData)

	newVM := &VM{
		ID:   respData.VMID,
		Name: name,
		UUID: respData.UUID,
		Node: selectedNode,
	}
	return newVM, nil
}

func (a *App) CreateVMOnNode(name string, templateID string, node string) (*VM, error) {
	if name == "" {
		return nil, fmt.Errorf("VM name cannot be empty")
	}
	if a.authToken == "" {
		return nil, fmt.Errorf("unauthorized: missing token")
	}

	var selectedTplID int
	selectedNode := node

	if strings.Contains(templateID, ":") {
		parts := strings.SplitN(templateID, ":", 2)
		if _, err := strconv.Atoi(parts[0]); err != nil {
			if selectedNode == "" {
				selectedNode = parts[0]
			}
			if id, err := strconv.Atoi(parts[1]); err == nil {
				selectedTplID = id
			}
		} else {
			if id, err := strconv.Atoi(parts[0]); err == nil {
				selectedTplID = id
			}
		}
	} else if id, err := strconv.Atoi(templateID); err == nil {
		selectedTplID = id
	}

	if selectedTplID == 0 {
		for _, tpl := range a.templates {
			if fmt.Sprintf("%d", tpl.ID) == templateID || tpl.Name == templateID || tpl.UUID == templateID || fmt.Sprintf("%s:%d", tpl.Node, tpl.ID) == templateID || fmt.Sprintf("%d:%s", tpl.ID, tpl.Name) == templateID {
				selectedTplID = int(tpl.ID)
				if selectedNode == "" {
					selectedNode = tpl.Node
				}
				break
			}
		}
	}

	if selectedTplID == 0 {
		return nil, fmt.Errorf("invalid template ID: %s", templateID)
	}

	payload := map[string]interface{}{
		"name":        name,
		"template_id": selectedTplID,
	}
	if selectedNode != "" {
		payload["node"] = selectedNode
	}
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("failed to encode create VM request: %w", err)
	}

	req, err := http.NewRequest("POST", a.backendURL+"/vms/create", bytes.NewBuffer(bodyBytes))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", a.authToken)

	client := &http.Client{Timeout: 15 * time.Minute}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("failed to reach backend at %s: %v", a.backendURL, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		var errData struct {
			Error string `json:"error"`
		}
		if json.NewDecoder(resp.Body).Decode(&errData) == nil && errData.Error != "" {
			return nil, fmt.Errorf("%s", errData.Error)
		}
		return nil, fmt.Errorf("backend returned status %d", resp.StatusCode)
	}

	var respData struct {
		UUID      string `json:"uuid"`
		VMID      uint64 `json:"vmid"`
		ProjectID string `json:"project_id"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&respData); err != nil {
		respData.UUID = fmt.Sprintf("vm-%d", time.Now().Unix())
	}

	newVM := &VM{
		ID:   respData.VMID,
		Name: name,
		Node: node,
		UUID: respData.UUID,
	}
	return newVM, nil
}

func (a *App) StartPTY() error {
	if a.consoleModeVM == "" {
		return fmt.Errorf("not in console mode")
	}

	shell := os.Getenv("SHELL")
	if shell == "" {
		shell = "sh"
	}
	c := exec.Command(shell)

	ptmx, err := pty.Start(c)
	if err != nil {
		return fmt.Errorf("failed to start pty: %v", err)
	}
	a.ptyFile = ptmx

	go func() {
		buf := make([]byte, 1024)
		for {
			n, err := ptmx.Read(buf)
			if err != nil {
				break
			}
			runtime.EventsEmit(a.ctx, "pty-data", string(buf[:n]))
		}
	}()
	return nil
}

func (a *App) WritePTY(data string) {
	if a.ptyFile != nil {
		a.ptyFile.Write([]byte(data))
	}
}

func (a *App) ResizePTY(rows, cols uint16) {
	if a.ptyFile != nil {
		pty.Setsize(a.ptyFile, &pty.Winsize{
			Rows: rows,
			Cols: cols,
		})
	}
}

func (a *App) AddNIC(id string) (string, error) {
	vmid, vmName, err := a.getNumericVMID(id)
	if err != nil {
		return "", err
	}
	if a.authToken == "" {
		return "", fmt.Errorf("unauthorized: missing token")
	}

	payload := map[string]int{"vmid": vmid}
	bodyBytes, _ := json.Marshal(payload)
	req, err := http.NewRequest("POST", a.backendURL+"/vms/network/add-nic", bytes.NewBuffer(bodyBytes))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", a.authToken)

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("failed to add NIC: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		var errData struct {
			Error string `json:"error"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&errData)
		if errData.Error != "" {
			return "", fmt.Errorf("add NIC failed: %s", errData.Error)
		}
		return "", fmt.Errorf("failed to add NIC (status %d)", resp.StatusCode)
	}

	var res struct {
		Nic string `json:"nic"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&res)

	return fmt.Sprintf("Added %s to %s", res.Nic, vmName), nil
}

func (a *App) RemoveNIC(id string, nic string) (string, error) {
	vmid, vmName, err := a.getNumericVMID(id)
	if err != nil {
		return "", err
	}
	if a.authToken == "" {
		return "", fmt.Errorf("unauthorized: missing token")
	}

	payload := map[string]interface{}{"vmid": vmid, "nic": nic}
	bodyBytes, _ := json.Marshal(payload)
	req, err := http.NewRequest("POST", a.backendURL+"/vms/network/remove", bytes.NewBuffer(bodyBytes))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", a.authToken)

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("failed to remove NIC: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		var errData struct {
			Error string `json:"error"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&errData)
		if errData.Error != "" {
			return "", fmt.Errorf("remove NIC failed: %s", errData.Error)
		}
		return "", fmt.Errorf("failed to remove NIC (status %d)", resp.StatusCode)
	}

	return fmt.Sprintf("Removed %s from %s", nic, vmName), nil
}

func (a *App) ConnectVMs(id1, nic1, id2, nic2 string) (string, error) {
	vmid1, vmName1, err := a.getNumericVMID(id1)
	if err != nil {
		return "", err
	}
	vmid2, vmName2, err := a.getNumericVMID(id2)
	if err != nil {
		return "", err
	}
	if vmid1 == vmid2 {
		return "", fmt.Errorf("cannot connect a VM to itself")
	}
	if a.authToken == "" {
		return "", fmt.Errorf("unauthorized: missing token")
	}

	payload := map[string]interface{}{
		"vmid1": vmid1,
		"vmid2": vmid2,
		"nic1":  nic1,
		"nic2":  nic2,
	}
	bodyBytes, _ := json.Marshal(payload)
	req, err := http.NewRequest("POST", a.backendURL+"/vms/network/create", bytes.NewBuffer(bodyBytes))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", a.authToken)

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("failed to connect VMs: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		var errData struct {
			Error string `json:"error"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&errData)
		if errData.Error != "" {
			return "", fmt.Errorf("connection failed: %s", errData.Error)
		}
		return "", fmt.Errorf("failed to connect VMs (status %d)", resp.StatusCode)
	}

	return fmt.Sprintf("Connected %s (%s) <--> %s (%s)", vmName1, nic1, vmName2, nic2), nil
}

func (a *App) DisconnectVMs(id1, id2 string) (string, error) {
	vmid1, vmName1, err := a.getNumericVMID(id1)
	if err != nil {
		return "", err
	}
	vmid2, vmName2, err := a.getNumericVMID(id2)
	if err != nil {
		return "", err
	}
	if a.authToken == "" {
		return "", fmt.Errorf("unauthorized: missing token")
	}

	payload := map[string]interface{}{
		"vmid1":        vmid1,
		"vmid2":        vmid2,
		"vmid":         vmid1,
		"target_vm_id": vmid2,
	}
	bodyBytes, _ := json.Marshal(payload)
	req, err := http.NewRequest("POST", a.backendURL+"/vms/network/disconnect", bytes.NewBuffer(bodyBytes))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", a.authToken)

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("failed to disconnect VMs: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		var errData struct {
			Error string `json:"error"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&errData)
		if errData.Error != "" {
			return "", fmt.Errorf("disconnect failed: %s", errData.Error)
		}
		return "", fmt.Errorf("failed to disconnect VMs (status %d)", resp.StatusCode)
	}

	return fmt.Sprintf("Disconnected %s and %s", vmName1, vmName2), nil
}

func (a *App) ConnectToLabNetwork(id string) (string, error) {
	vmid, vmName, err := a.getNumericVMID(id)
	if err != nil {
		return "", err
	}
	if a.authToken == "" {
		return "", fmt.Errorf("unauthorized: missing token")
	}

	payload := map[string]interface{}{"vmid": vmid}
	bodyBytes, _ := json.Marshal(payload)
	req, err := http.NewRequest("POST", a.backendURL+"/vms/network/lab-connect", bytes.NewBuffer(bodyBytes))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", a.authToken)

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("failed to connect to lab network: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		var errData struct {
			Error string `json:"error"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&errData)
		if errData.Error != "" {
			return "", fmt.Errorf("lab connect failed: %s", errData.Error)
		}
		return "", fmt.Errorf("failed to connect to lab network (status %d)", resp.StatusCode)
	}

	return fmt.Sprintf("Stroj %s byl připojen k laboratorní síti (Internet)", vmName), nil
}

func (a *App) DisconnectFromLabNetwork(id string) (string, error) {
	vmid, vmName, err := a.getNumericVMID(id)
	if err != nil {
		return "", err
	}
	if a.authToken == "" {
		return "", fmt.Errorf("unauthorized: missing token")
	}

	payload := map[string]interface{}{"vmid": vmid}
	bodyBytes, _ := json.Marshal(payload)
	req, err := http.NewRequest("POST", a.backendURL+"/vms/network/lab-disconnect", bytes.NewBuffer(bodyBytes))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", a.authToken)

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("failed to disconnect from lab network: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		var errData struct {
			Error string `json:"error"`
		}
		_ = json.NewDecoder(resp.Body).Decode(&errData)
		if errData.Error != "" {
			return "", fmt.Errorf("lab disconnect failed: %s", errData.Error)
		}
		return "", fmt.Errorf("failed to disconnect from lab network (status %d)", resp.StatusCode)
	}

	return fmt.Sprintf("Stroj %s byl odpojen od laboratorní sítě", vmName), nil
}

func (a *App) Login(email, password string) (*AuthResult, error) {
	if email == "" || password == "" {
		return nil, fmt.Errorf("email and password cannot be empty")
	}

	payload := map[string]string{
		"email":    email,
		"password": password,
	}
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("failed to encode login request: %w", err)
	}

	client := &http.Client{Timeout: 5 * time.Second}
	resp, err := client.Post(a.backendURL+"/auth/login", "application/json", bytes.NewBuffer(bodyBytes))
	if err != nil {
		return nil, fmt.Errorf("failed to reach backend at %s: %v", a.backendURL, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusOK {
		var respData struct {
			Token string `json:"token"`
			Role  string `json:"role"`
			User  string `json:"user"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&respData); err != nil {
			return nil, fmt.Errorf("failed to parse login response: %w", err)
		}
		if respData.Token == "" {
			return nil, fmt.Errorf("backend returned empty token")
		}

		a.authToken = respData.Token
		a.userEmail = email
		a.userRole = respData.Role
		return &AuthResult{
			Token: respData.Token,
			Email: email,
			Role:  respData.Role,
		}, nil
	}

	if resp.StatusCode == http.StatusBadRequest {
		return nil, fmt.Errorf("invalid login request format")
	}

	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusInternalServerError {
		return nil, fmt.Errorf("Neplatný e-mail nebo heslo.")
	}

	if resp.StatusCode == http.StatusTooManyRequests {
		return nil, fmt.Errorf("%s", tooManyAttemptsMessage(resp.Header.Get("Retry-After")))
	}

	return nil, fmt.Errorf("login failed with status %d", resp.StatusCode)
}

func (a *App) GetNodes(token string) ([]ProxmoxNode, error) {
	if token == "" {
		token = a.authToken
	}
	if token == "" {
		return []ProxmoxNode{}, fmt.Errorf("unauthorized: missing token")
	}

	req, err := http.NewRequest("GET", a.backendURL+"/nodes", nil)
	if err != nil {
		return []ProxmoxNode{}, err
	}
	req.Header.Set("Authorization", token)

	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return []ProxmoxNode{}, fmt.Errorf("failed to reach backend at %s: %v", a.backendURL, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return []ProxmoxNode{}, fmt.Errorf("failed to fetch nodes: status %d", resp.StatusCode)
	}

	var nodes []ProxmoxNode
	if err := json.NewDecoder(resp.Body).Decode(&nodes); err != nil {
		return []ProxmoxNode{}, fmt.Errorf("failed to parse nodes: %w", err)
	}
	if nodes == nil {
		nodes = []ProxmoxNode{}
	}
	a.nodes = nodes
	return nodes, nil
}

func (a *App) GetRole() string {
	return a.userRole
}

func (a *App) VerifySession(token string) (bool, error) {
	if token == "" {
		return false, nil
	}

	req, err := http.NewRequest("GET", a.backendURL+"/ping", nil)
	if err != nil {
		return false, err
	}
	req.Header.Set("Authorization", token)

	client := &http.Client{Timeout: 5 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return false, fmt.Errorf("failed to reach backend at %s: %v", a.backendURL, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusOK {
		a.authToken = token
		return true, nil
	}
	return false, nil
}

// tooManyAttemptsMessage turns a Retry-After value (seconds) into a user-facing message.
func tooManyAttemptsMessage(retryAfter string) string {
	secs, err := strconv.Atoi(strings.TrimSpace(retryAfter))
	if err != nil || secs <= 0 {
		return "Příliš mnoho neúspěšných pokusů o přihlášení. Zkuste to prosím později."
	}
	mins := (secs + 59) / 60
	return fmt.Sprintf("Příliš mnoho neúspěšných pokusů o přihlášení. Zkuste to znovu za %d min.", mins)
}

// Logout ends the session on the backend (best effort) and clears local state.
func (a *App) Logout() {
	if a.authToken != "" {
		if req, err := http.NewRequest("POST", a.backendURL+"/auth/logout", nil); err == nil {
			req.Header.Set("Authorization", a.authToken)
			client := &http.Client{Timeout: 5 * time.Second}
			if resp, err := client.Do(req); err == nil {
				resp.Body.Close()
			}
		}
	}
	a.authToken = ""
	a.userEmail = ""
	a.userRole = ""
}
