var InstallationProgress: TOutputMarqueeProgressWizardPage;

procedure ShowInstallationProgress(Stage: String);
begin
 if InstallationProgress = nil then
   InstallationProgress := CreateOutputMarqueeProgressPage('正在安装元考 MetaExam', '正在处理安装步骤，请稍候');
 InstallationProgress.SetText(Stage, '耗时取决于磁盘速度、数据量和服务启动情况。');
 InstallationProgress.Show;
 InstallationProgress.Animate;
end;

procedure HideInstallationProgress;
begin
 if InstallationProgress <> nil then InstallationProgress.Hide;
end;

procedure InstallationProgressOutput(const S: String; const Error, FirstLine: Boolean);
var Stage, Code: String;
begin
 { Only fixed progress tokens enter the UI/log. Never log arbitrary child output. }
 if Error or (Copy(S, 1, 18) <> 'METAEXAM_PROGRESS:') then Exit;
 Code := Copy(S, 19, Length(S));
 Stage := '';
 case Code of
   'VALIDATE': Stage := '正在检查安装目录、配置和服务';
   'RECOVER_RECORD': Stage := '正在核对并恢复安装记录';
   'STOP_SERVICES': Stage := '正在停止本安装的服务';
   'BACKUP': Stage := '正在备份现有程序和数据';
   'UPDATE_PROGRAM': Stage := '正在更新程序文件';
   'MIGRATE': Stage := '正在更新数据库结构';
   'PORTS': Stage := '正在检查端口';
   'DATA_PERMISSIONS': Stage := '正在设置数据目录权限';
   'SERVICES': Stage := '正在配置系统服务';
   'SERVICE_PERMISSIONS': Stage := '正在设置服务权限';
   'CONFIGURATION': Stage := '正在保存运行配置';
   'FIREWALL': Stage := '正在配置局域网访问';
   'DATABASE_START': Stage := '正在启动数据库';
   'DATABASE_READY': Stage := '正在等待数据库就绪';
   'INITIALIZATION_TOKEN': Stage := '正在准备管理员初始化';
   'START_SERVICES': Stage := '正在启动应用服务';
   'HEALTH': Stage := '正在检查数据库、API 和 Worker';
   'COMPLETE': Stage := '当前步骤已完成，正在继续安装';
 end;
 if Stage = '' then Exit;
 ShowInstallationProgress(Stage);
 Log('INSTALLATION_PROGRESS ' + Code);
end;
