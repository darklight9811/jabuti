import { PageHeader } from "@/features/shell/ui/page-header";
import { CircleUser, KeyRound, MessageSquare, Plug, Server, ShieldCheck, UserRound } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { Accounts } from "@/features/auth/ui/accounts";
import { Annotator } from "@/features/settings/ui/annotator";
import { BasePrompt } from "@/features/settings/ui/base-prompt";
import { Connection } from "@/features/settings/ui/connection";
import { WebMcp } from "@/features/settings/ui/webmcp-panel";
import { PiiTest } from "@/features/governance/ui/pii-test";
import { Deletions } from "@/features/governance/ui/deletions";
import { Policy } from "@/features/governance/ui/policy";
import { HubKey } from "@/features/hub/ui/hub-key";
import { OpenRouter } from "@/features/openrouter/ui/openrouter-panel";
import { McpSettings } from "@/features/mcp/ui/mcp-settings";
import { Chat } from "@/features/chat/domain/types";
import { LanguageSelect } from "@/shared/i18n/language-select";
import { SidebarPages } from "@/features/settings/ui/sidebar-pages";
import { Panel } from "@/features/settings/ui/panel";

/** Studio settings: the connection and this browser's data, and the data policy the model server enforces. */
export function Settings() {
  return (
    <div className="space-y-6">
      <PageHeader crumbs={[{ label: "Settings" }]} title="Settings" description={"Connection, data policy, how the chat behaves, who you annotate as, and the services the studio can use."} />
      <Tabs defaultValue="general">
        <TabsList>
          <TabsTrigger value="general">
            <Server />
            General
          </TabsTrigger>
          <TabsTrigger value="account">
            <CircleUser />
            Account
          </TabsTrigger>
          <TabsTrigger value="policy">
            <ShieldCheck />
            Data policy
          </TabsTrigger>
          <TabsTrigger value="chat">
            <MessageSquare />
            Chat
          </TabsTrigger>
          <TabsTrigger value="annotator">
            <UserRound />
            Annotator
          </TabsTrigger>
          <TabsTrigger value="keys">
            <KeyRound />
            Keys
          </TabsTrigger>
          <TabsTrigger value="mcp">
            <Plug />
            MCP
          </TabsTrigger>
        </TabsList>
        <TabsContent value="general" className="grid gap-5">
          <Panel title="Interface language" note="Kept in this browser. Text you and your models write is never translated.">
            <LanguageSelect />
          </Panel>
          <SidebarPages />
          <Connection />
          <WebMcp />
        </TabsContent>
        <TabsContent value="account" className="grid gap-5">
          <Accounts />
        </TabsContent>
        <TabsContent value="policy" className="grid gap-5">
          <Policy />
          <Deletions />
          <PiiTest />
        </TabsContent>
        <TabsContent value="chat">
          <BasePrompt />
        </TabsContent>
        <TabsContent value="annotator">
          <Annotator />
        </TabsContent>
        <TabsContent value="keys" className="grid gap-5">
          <OpenRouter />
          <HubKey />
        </TabsContent>
        <TabsContent value="mcp">
          <McpSettings />
        </TabsContent>
      </Tabs>
    </div>
  );
}
