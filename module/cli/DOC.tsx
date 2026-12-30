/** @jsxImportSource @travetto/doc/support */
import { c, d } from '@travetto/doc';
import { Runtime, toConcrete } from '@travetto/runtime';
import { Enum, Float, Integer, Match, Max, MaxLength, Min, MinLength, Precision, Schema, type ValidationError } from '@travetto/schema';

import { CliCommand } from './src/registry/decorator.ts';
import { HELP_FLAG } from './src/types.ts';
import { CliServiceCommand } from './support/cli.service.ts';

const ValidationErrorContract = toConcrete<ValidationError>();

const config = { module: '@travetto-doc/cli' };

export const text = (
  <>
    <c.StdHeader />
    The cli module represents the primary entry point for execution within the framework. One of the main goals for this module is
    extensibility, as adding new entry points is meant to be trivial. The framework leverages this module for exposing all executable tools
    and entry points. To see a high level listing of all supported commands, invoke {d.input('trv --help')}
    <c.Execution title="General Usage" cmd="trv" args={[HELP_FLAG]} config={{ workingDirectory: Runtime.workspace.path }} />
    This listing is from the {d.library('Travetto')} monorepo, and represents the majority of tools that can be invoked from the command
    line. <br />
    This module also has a tight integration with the {d.library('TravettoPlugin')}, allowing the editing experience to benefit from the
    commands defined. The most commonly used commands will be the ones packaged with the framework, but its also very easy to create new
    commands. With the correct configuration, these commands will also be exposed within VSCode.
    <br />
    At it's heart, a cli command is the contract defined by what flags, and what arguments the command supports. Within the framework this
    requires three criteria to be met:
    <ul>
      <li>
        The file must be located in the {d.path('support/')} folder, and have a name that matches {d.path('cli.*.ts')}
      </li>
      <li>The file must be a class that has a main method</li>
      <li>The class must use the {CliCommand} decorator</li>
    </ul>
    <c.Code title="Basic Command" src="@travetto-doc/cli/support/cli.basic.ts" />
    <c.Execution title="Basic Command Help" cmd="trv" args={['basic', HELP_FLAG]} config={config} />
    <c.Section title="Command Naming">
      The file name {d.path('support/cli.<name>.ts')} has a direct mapping to the cli command name. This hard mapping allows for the
      framework to be able to know which file to invoke without needing to load all command-related files. <br />
      Examples of mappings:
      <ul>
        <li>
          {d.path('cli.test.ts')} maps to {d.input('test')}
        </li>
        <li>
          {d.path('cli.pack_docker.ts')} maps to {d.input('pack:docker')}
        </li>
        <li>
          {d.path('cli.email_template.ts')} maps to {d.input('email:template')}
        </li>
      </ul>
      The pattern is that underscores(_) translate to colons (:), and the {d.input('cli.')} prefix, and {d.input('.ts')} suffix are dropped.
    </c.Section>
    <c.Section title="Binding Flags">
      {CliCommand} is a wrapper for {Schema}, and so every class that uses the {CliCommand} decorator is now a full {Schema} class. The
      fields of the class represent the flags that are available to the command.
      <c.Code title="Basic Command with Flag" src="@travetto-doc/cli/support/cli.basic_flag.ts" />
      <c.Execution title="Basic Command with Flag Help" cmd="trv" args={['basic:flag', HELP_FLAG]} config={config} />
      As you can see the command now has the support of a basic boolean flag to determine if the response should be loud or not. The default
      value here is undefined/false, and so is an opt-in experience.
      <c.Execution title="Basic Command with Loud Flag" cmd="trv" args={['basic:flag', '--loud']} config={config} />
      The {CliCommand} supports the following data types for flags:
      <ul>
        <li>Boolean values</li>
        <li>
          Number values. The {Integer}, {Float}, {Precision}, {Min} and {Max} decorators help provide additional validation.
        </li>
        <li>
          String values. {MinLength}, {MaxLength}, {Match} and {Enum} provide additional constraints
        </li>
        <li>
          Date values. The {Min} and {Max} decorators help provide additional validation.
        </li>
        <li>String lists. Same as String, but allowing multiple values.</li>
        <li>Numeric lists. Same as Number, but allowing multiple values.</li>
      </ul>
    </c.Section>
    <c.Section title="Binding Arguments">
      The {d.method('main()')} method is the entrypoint for the command, represents a series of parameters. Some will be required, some may
      be optional. The arguments support all types supported by the flags, and decorators can be provided using the decorators inline on
      parameters. Optional arguments in the method, will be optional at run time, and filled with the provided default values.
      <c.Code title="Basic Command with Arg" src="@travetto-doc/cli/support/cli.basic_arg.ts" />
      <c.Execution title="Basic Command" cmd="trv" args={['basic:arg', HELP_FLAG]} config={config} />
      <c.Execution title="Basic Command with Invalid Loud Arg" cmd="trv" args={['basic:arg', '20']} config={config} />
      <c.Execution title="Basic Command with Loud Arg > 7" cmd="trv" args={['basic:arg', '8']} config={config} />
      <c.Execution title="Basic Command without Arg" cmd="trv" args={['basic:arg']} config={config} />
      Additionally, if you provide a field as an array, it will collect all valid values (excludes flags, and any arguments past a{' '}
      {d.input('--')}).
      <c.Code title="Basic Command with Arg List" src="@travetto-doc/cli/support/cli.basic_arg-list.ts" />
      <c.Execution title="Basic Command" cmd="trv" args={['basic:arg-list', HELP_FLAG]} config={config} />
      <c.Execution title="Basic Arg List" cmd="trv" args={['basic:arg-list', '10', '5', '3', '9', '8', '1']} config={config} />
      <c.Execution
        title="Basic Arg List with Invalid Number"
        cmd="trv"
        args={['basic:arg-list', '10', '5', '3', '9', '20', '1']}
        config={config}
      />
      <c.Execution
        title="Basic Arg List with Reverse"
        cmd="trv"
        args={['basic:arg-list', '-r', '10', '5', '3', '9', '8', '1']}
        config={config}
      />
    </c.Section>
    <c.Section title="Customization">
      By default, all fields are treated as flags and all parameters of {d.method('main()')} are treated as arguments within the validation
      process. Like the standard {Schema} behavior, we can leverage the metadata of the fields/parameters to help provide additional
      customization/context for the users of the commands.
      <c.Code title="Custom Command with Metadata" src="@travetto-doc/cli/support/cli.custom_arg.ts" />
      <c.Execution title="Custom Command Help" cmd="trv" args={['custom:arg', HELP_FLAG]} config={config} />
      <c.Execution title="Custom Command Help with overridden Text" cmd="trv" args={['custom:arg', '10', '-m', 'cUsToM']} config={config} />
      <c.Execution title="Custom Command Help with default Text" cmd="trv" args={['custom:arg', '6']} config={config} />
    </c.Section>
    <c.Section title="Environment Variable Support">
      In addition to standard flag overriding (e.g. {d.input('/** @alias -m */')}), the command execution also supports allowing environment
      variables to provide values (secondary to whatever is passed in on the command line).
      <c.Code title="Custom Command with Env Var" src="@travetto-doc/cli/support/cli.custom_env-arg.ts" />
      <c.Execution title="Custom Command Help" cmd="trv" args={['custom:env-arg', HELP_FLAG]} config={config} />
      <c.Execution title="Custom Command Help with default Text" cmd="trv" args={['custom:env-arg', '6']} config={config} />
      <c.Execution
        title="Custom Command Help with overridden Text"
        cmd="trv"
        args={['custom:env-arg', '10']}
        config={{
          ...config,
          env: { MESSAGE: 'CuStOm' },
          formatCommand: (cmd, ...args) => `MESSAGE=CuStOm ${cmd} ${args.flat().join(' ')}`
        }}
      />
      <c.Execution
        title="Custom Command Help with overridden Text"
        cmd="trv"
        args={['custom:env-arg', '7']}
        config={{
          ...config,
          env: { MESSAGE: 'CuStOm' },
          formatCommand: (cmd, ...args) => `MESSAGE=CuStOm ${cmd} ${args.flat().join(' ')}`
        }}
      />
    </c.Section>
    <c.Section title="Flag File Support">
      Sometimes its also convenient, especially with commands that support a variety of flags, to provide easy access to pre-defined sets of
      flags. Flag files represent a snapshot of command line arguments and flags, as defined in a file. When referenced, these inputs are
      essentially injected into the command line as if the user had typed them manually.
      <c.Code language="bash" title="Example Flag File" src="doc/base.flags" />
      As you can see in this file, it provides easy access to predefine the host, port, and user flags.
      <c.Code language="bash" title="Using a Flag File" src={`${d.trv} call:db +=base --password <custom>`} />
      The flag files can be included in one of a few ways:
      <ul>
        <li>
          {d.input('+=<name>')} - This translates into {d.input('<module>/support/<name>.flags')}, which is a convenient shorthand.
        </li>
        <li>{d.input('+=<module>/path/file.flags')} - This is a path-related file that will be resolved from the module's location.</li>
        <li>{d.input('+=/path/file.flags')} - This is an absolute path that will be read from the root of the file system.</li>
      </ul>
      Ultimately, after resolution, the content of these files will be injected inline within the location.
      <c.Code
        language="bash"
        title="Final arguments after Flag File resolution"
        src={`${d.trv} call:db --host localhost --port 3306 --username app --password <custom>`}
      />
    </c.Section>
    <c.Section title="VSCode Integration">
      By default, cli commands do not expose themselves to the VSCode extension, as the majority of them are not intended for that sort of
      operation. {d.module('@travetto/web')} does expose a cli target {d.input('web:http')} that will show up, to help run/debug a web
      application. Any command can mark itself as being a run target, and will be eligible for running from within the{' '}
      {d.library('TravettoPlugin')}. This is achieved by setting the {d.input('runTarget')} field on the {CliCommand} decorator. This means
      the target will be visible within the editor tooling.
      <c.Code title="Simple Run Target" src="doc/cli.run_simple.ts" />
    </c.Section>
    <c.Section title="Advanced Usage">
      <c.Code title="Anatomy of a Command" src="src/types.ts" startRe={/interface CliCommandShape/} endRe={/^\}/} />

      <c.SubSection title="Dependency Injection">
        If the goal is to run a more complex application, which may include depending on {d.module('@travetto/di')}, we can take a look at{' '}
        {d.module('@travetto/web')}'s target:
        <c.Code title="Simple Run Target" src="../web-http/support/cli.web_http.ts" />
        As noted in the example above, {d.input('fields')} is specified in this execution, with support for {d.input('module')}, and{' '}
        {d.input('env')}. These env flag is directly tied to the {Runtime} {d.field('name')} defined in the {d.module('@travetto/runtime')}{' '}
        module. <br />
        The {d.input('module')} field is slightly more complex, but is geared towards supporting commands within a monorepo context. This
        flag ensures that a module is specified if running from the root of the monorepo, and that the module provided is real, and can run
        the desired command. When running from an explicit module folder in the monorepo, the module flag is ignored.
      </c.SubSection>

      <c.SubSection title="Custom Validation">
        In addition to dependency injection, the command contract also allows for a custom validation function, which will have access to
        bound command (flags, and args) as well as the unknown arguments. When a command implements this method, any{' '}
        {ValidationErrorContract} errors that are returned will be shared with the user, and fail to invoke the {d.method('main')} method.
        <c.Code title="ValidationError" src={ValidationErrorContract} />A simple example of the validation can be found in the{' '}
        {d.input('doc')} command:
        <c.Code title="Simple Validation Example" src="@travetto/doc/support/cli.doc.ts" startRe={/^@Validator\(/} endRe={/^[}]\)/} />
      </c.SubSection>
    </c.Section>
    <c.CliHelpSection commandClass={CliServiceCommand}>
      The module provides the ability to start/stop/restart services as {d.library('Docker')} containers. This is meant to be used for
      development purposes, to minimize the effort of getting an application up and running. Services can be targeted individually or
      handled as a group.
      <c.CliHelpExecution commandClass={CliServiceCommand} config={{ workingDirectory: Runtime.workspace.path }} />A sample of all services
      available to the entire framework:
      <c.Execution title="All Services" cmd="trv" args={['service', 'status']} config={{ workingDirectory: Runtime.workspace.path }} />
      <c.SubSection title="Defining new Services">
        The services are defined as plain typescript files within the framework and can easily be extended:
        <c.Code title="Sample Service Definition" src="../model-mongo/support/service.mongo.ts" />
      </c.SubSection>
    </c.CliHelpSection>
  </>
);
